import { Injectable, Logger } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { LocalObjectStorage } from '../../core/storage/local-object-storage';
import type { IngestionInput } from './ingestion.constants';
import { KnowledgeIndexer } from './knowledge-indexer';
import { IngestionError } from './ingestion-error';
import { UsageError } from '../usage/usage-error';
import { KnowledgeChunkEntity } from '../knowledge/entities/knowledge-chunk.entity';
import { WebsiteIndexer } from '../websites/website-indexer';

interface Job {
  id: string;
  source_id: string;
  revision: number;
  operation: 'ingest' | 'purge';
  input: IngestionInput;
  attempts: number;
}
class ValidationError extends Error {}

@Injectable()
export class IngestionWorker {
  private readonly logger = new Logger(IngestionWorker.name);
  constructor(
    private readonly database: DataSource,
    private readonly storage: LocalObjectStorage,
    private readonly indexer: KnowledgeIndexer,
    private readonly websites: WebsiteIndexer,
  ) {}
  private transaction<T>(work: (manager: EntityManager) => Promise<T>) {
    return this.database.transaction(async (manager) => {
      await manager.query('SET LOCAL ROLE ai_saas_ingestion');
      return work(manager);
    });
  }
  private async context(manager: EntityManager, job: Job, lock = false) {
    await manager.query("SELECT set_config('app.ingestion_source',$1,true)", [job.source_id]);
    const sources = await manager.query<Array<{ chatbot_id: string; state: string }>>(
      'SELECT chatbot_id,state FROM knowledge_sources WHERE id=$1',
      [job.source_id],
    );
    const source = sources[0];
    if (!source) throw new ValidationError('SOURCE_REMOVED');
    await manager.query("SELECT set_config('app.ingestion_bot',$1,true)", [source.chatbot_id]);
    const bots = await manager.query<Array<{ workspace_id: string }>>(
      'SELECT workspace_id FROM chatbots WHERE id=$1',
      [source.chatbot_id],
    );
    if (!bots[0]) throw new ValidationError('SOURCE_REMOVED');
    if (lock) {
      await manager.query('SELECT id FROM chatbots WHERE id=$1 FOR UPDATE', [source.chatbot_id]);
      await manager.query('SELECT id FROM knowledge_sources WHERE id=$1 FOR UPDATE', [
        job.source_id,
      ]);
    }
    const prefix = `workspaces/${bots[0].workspace_id}/bots/${source.chatbot_id}/sources/${job.source_id}`;
    if (!job.input.objectKey.startsWith(prefix + '/revisions/' + job.revision + '/'))
      throw new ValidationError('INVALID_OBJECT_SCOPE');
    return { prefix, state: source.state };
  }
  async tick(): Promise<boolean> {
    await this.transaction(async (manager) => {
      await manager.query(
        `UPDATE ingestion_jobs SET status=CASE WHEN attempts % 3=0 THEN 'failed' ELSE 'retry' END,last_error='LEASE_EXPIRED',lease_until=NULL,available_at=now(),updated_at=now() WHERE status='running' AND lease_until<now()`,
      );
      await manager.query(
        `UPDATE ingestion_jobs SET status='failed',last_error='UPLOAD_INTERRUPTED',lease_until=NULL,updated_at=now() WHERE (status='awaiting_upload' AND (input->>'expiresAt')::timestamptz<now()) OR (status='uploading' AND lease_until<now())`,
      );
    });
    // Repeated cleanup also covers a crash between installing an object and publishing its metadata.
    const abandoned = await this.transaction((manager) =>
      manager.query<Job[]>(
        "SELECT * FROM ingestion_jobs WHERE operation='ingest' AND status='failed' AND last_error='UPLOAD_INTERRUPTED' ORDER BY updated_at LIMIT 20",
      ),
    );
    for (const job of abandoned) {
      try {
        await this.transaction((manager) => this.context(manager, job));
        const revisionPrefix = job.input.objectKey.slice(0, job.input.objectKey.lastIndexOf('/'));
        await this.storage.purgeRevision(revisionPrefix);
        await this.transaction(async (manager) => {
          await manager.query(
            "UPDATE ingestion_jobs SET last_error='UPLOAD_EXPIRED' WHERE id=$1 AND status='failed' AND last_error='UPLOAD_INTERRUPTED'",
            [job.id],
          );
        });
      } catch {
        this.logger.warn('Private upload cleanup will retry.');
      }
    }
    const job = await this.transaction(async (manager) => {
      const rows = await manager.query<Job[]>(
        `WITH claimed AS (UPDATE ingestion_jobs SET status='running',attempts=attempts+1,lease_until=now()+interval '60 seconds',updated_at=now() WHERE id=(SELECT id FROM ingestion_jobs WHERE status IN ('queued','retry') AND available_at<=now() ORDER BY available_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *) SELECT * FROM claimed`,
      );
      return rows[0];
    });
    if (!job) return false;
    this.logger.log({
      event: 'ingestion.claimed',
      jobId: job.id,
      operation: job.operation,
      attempt: job.attempts,
    });
    const abort = new AbortController();
    const heartbeat = setInterval(() => {
      void this.transaction(async (manager) => {
        const rows = await manager.query<Array<{ id: string }>>(
          "WITH renewed AS (UPDATE ingestion_jobs SET lease_until=now()+interval '60 seconds' WHERE id=$1 AND status='running' AND attempts=$2 AND lease_until>now() RETURNING id) SELECT id FROM renewed",
          [job.id, job.attempts],
        );
        if (!rows.length) abort.abort();
      }).catch(() => abort.abort());
    }, 15000);
    let outputKey: string | undefined;
    try {
      const context = await this.transaction((manager) => this.context(manager, job));
      if (job.operation === 'purge') {
        await this.storage.purgeSource(context.prefix);
        await this.transaction(async (manager) => {
          await this.context(manager, job, true);
          const rows = await manager.query<Array<{ id: string }>>(
            "SELECT id FROM ingestion_jobs WHERE id=$1 AND status='running' AND attempts=$2 AND lease_until>now() FOR UPDATE",
            [job.id, job.attempts],
          );
          if (rows.length)
            await manager.query("DELETE FROM knowledge_sources WHERE id=$1 AND state='deleting'", [
              job.source_id,
            ]);
        });
      } else {
        if (context.state !== 'active') throw new ValidationError('SOURCE_REMOVED');
        const website = job.input.profile.startsWith('website-')
          ? await this.websites.prepare(
              job.input,
              context.prefix,
              job.revision,
              job.attempts,
              abort.signal,
            )
          : null;
        const prepared =
          website ??
          (await this.indexer.prepare(
            job.input,
            context.prefix,
            job.revision,
            job.attempts,
            abort.signal,
          ));
        outputKey = prepared.outputKey;
        const accepted = await this.transaction(async (manager) => {
          await this.context(manager, job, true);
          const lease = await manager.query<Array<{ id: string }>>(
            "SELECT id FROM ingestion_jobs WHERE id=$1 AND status='running' AND attempts=$2 AND lease_until>now() FOR UPDATE",
            [job.id, job.attempts],
          );
          const current = await manager.query<Array<{ id: string }>>(
            "SELECT id FROM knowledge_sources WHERE id=$1 AND state='active' AND revision=$2",
            [job.source_id, job.revision],
          );
          if (!lease.length || !current.length) return false;
          if (website?.discovery || (website && !prepared.chunks.length)) {
            await manager.query(
              'UPDATE ingestion_jobs SET status=$3,output_key=$2,lease_until=NULL,last_error=$4,updated_at=now() WHERE id=$1',
              [
                job.id,
                outputKey,
                website.discovery ? 'completed' : 'failed',
                website.discovery ? null : 'WEBSITE_NO_PAGES',
              ],
            );
            return true;
          }
          await manager
            .getRepository(KnowledgeChunkEntity)
            .delete({ sourceId: job.source_id, revision: job.revision });
          await manager.getRepository(KnowledgeChunkEntity).insert(
            prepared.chunks.map((chunk) => ({
              ...chunk,
              sourceId: job.source_id,
              revision: job.revision,
            })),
          );
          if (website) {
            await manager.query('DELETE FROM website_pages WHERE source_id=$1 AND revision=$2', [
              job.source_id,
              job.revision,
            ]);
            for (const page of website.websitePages)
              await manager.query(
                'INSERT INTO website_pages(source_id,revision,page,url,content_hash) VALUES($1,$2,$3,$4,$5)',
                [job.source_id, job.revision, page.page, page.url, page.content_hash],
              );
          }
          await manager.query(
            'UPDATE knowledge_sources SET active_revision=$2,updated_at=now() WHERE id=$1',
            [job.source_id, job.revision],
          );
          await manager.query(
            "UPDATE ingestion_jobs SET status='completed',output_key=$2,lease_until=NULL,last_error=NULL,updated_at=now() WHERE id=$1",
            [job.id, outputKey],
          );
          await manager.query('DELETE FROM knowledge_chunks WHERE source_id=$1 AND revision<>$2', [
            job.source_id,
            job.revision,
          ]);
          if (website)
            await manager.query('DELETE FROM website_pages WHERE source_id=$1 AND revision<>$2', [
              job.source_id,
              job.revision,
            ]);
          return true;
        });
        if (!accepted) await this.storage.remove([outputKey]);
      }
    } catch (error) {
      // A lost commit response is ambiguous. Retain the immutable manifest; source purge
      // cleans unused attempts without deleting an artifact a committed revision references.
      const permanent =
        error instanceof UsageError ||
        error instanceof ValidationError ||
        (error instanceof IngestionError && !error.retryable);
      const code =
        error instanceof UsageError
          ? error.code
          : error instanceof ValidationError || error instanceof IngestionError
            ? error.message
            : 'STORAGE_UNAVAILABLE';
      await this.transaction(async (manager) => {
        await manager.query(
          "UPDATE ingestion_jobs SET status=$3,last_error=$4,lease_until=NULL,available_at=now()+$5*interval '1 second',updated_at=now() WHERE id=$1 AND status='running' AND attempts=$2 AND lease_until>now()",
          [
            job.id,
            job.attempts,
            permanent || job.attempts % 3 === 0 ? 'failed' : 'retry',
            code,
            Math.min(60, 5 * 2 ** ((job.attempts - 1) % 3)),
          ],
        );
      });
      this.logger.warn({ event: 'ingestion.failed', jobId: job.id, attempt: job.attempts, code });
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }
}
