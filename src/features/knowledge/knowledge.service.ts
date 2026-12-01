import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { EntityManager } from 'typeorm';
import { LocalObjectStorage } from '../../core/storage/local-object-storage';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { ChatbotRepository } from '../chatbots/chatbot.repository';
import { IngestionJobEntity } from '../ingestion/entities/ingestion-job.entity';
import { ingestionLimits, retryableErrors } from '../ingestion/ingestion.constants';
import { KnowledgeSourceEntity } from './entities/knowledge-source.entity';
import { initialEmbeddingProfile } from '../ai-providers/model-registry';
import type { CreateUploadDto, TextSourceDto } from './knowledge.dto';

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly access: WorkspaceAccess,
    private readonly storage: LocalObjectStorage,
  ) {}
  private scoped<T>(
    actor: Principal,
    workspaceId: string,
    botId: string,
    write: boolean,
    work: (manager: EntityManager) => Promise<T>,
  ) {
    return this.access.scoped(actor, workspaceId, false, async (repository, _workspace, role) => {
      if (write && role === 'viewer')
        throw new ForbiddenException('Viewers cannot change knowledge.');
      await new ChatbotRepository(repository.manager, workspaceId).require(botId, write);
      return work(repository.manager);
    });
  }
  list(actor: Principal, workspaceId: string, botId: string) {
    return this.scoped(actor, workspaceId, botId, false, async (manager) => {
      const sources = await manager
        .getRepository(KnowledgeSourceEntity)
        .find({ where: { chatbotId: botId }, order: { createdAt: 'DESC' }, take: 100 });
      const jobs = sources.length
        ? await manager
            .getRepository(IngestionJobEntity)
            .createQueryBuilder('job')
            .innerJoin(
              KnowledgeSourceEntity,
              'source',
              'source.id=job.source_id AND source.revision=job.revision',
            )
            .where('source.chatbot_id=:botId', { botId })
            .getMany()
        : [];
      const jobMap = new Map(
        jobs.map((job) => [`${job.sourceId}:${job.revision}:${job.operation}`, job]),
      );
      return sources.map((source) => {
        const job = jobMap.get(
          `${source.id}:${source.revision}:${source.state === 'deleting' ? 'purge' : 'ingest'}`,
        );
        return {
          id: source.id,
          name: source.name,
          kind: source.kind,
          state: source.state,
          createdAt: source.createdAt,
          activeRevision: source.activeRevision,
          revision: source.revision,
          job: job
            ? {
                status: job.status,
                attempts: job.attempts,
                error: job.lastError,
                canRetry: job.status === 'failed' && retryableErrors.includes(job.lastError ?? ''),
              }
            : null,
        };
      });
    });
  }
  create(
    actor: Principal,
    workspaceId: string,
    botId: string,
    input: CreateUploadDto,
    existingId?: string,
    expectedRevision?: number,
  ) {
    return this.scoped(actor, workspaceId, botId, true, async (manager) => {
      const name = Array.from(input.name.trim())
        .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
        .join('');
      if (!name) throw new BadRequestException('Enter a file name.');
      if (
        input.bytes >
        (input.contentType === 'text/plain' ? ingestionLimits.textBytes : ingestionLimits.pdfBytes)
      )
        throw new BadRequestException('PDF limit is 10 MB; text limit is 2 MB.');
      if (
        !existingId &&
        (await manager.getRepository(KnowledgeSourceEntity).countBy({ chatbotId: botId })) >=
          ingestionLimits.sourcesPerBot
      )
        throw new BadRequestException('Remove a source before uploading more files (limit 100).');
      const previous = existingId
        ? await manager.getRepository(KnowledgeSourceEntity).findOne({
            where: { id: existingId, chatbotId: botId, state: 'active' },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      if (existingId && !previous) throw new NotFoundException('Source not found.');
      if (previous?.kind === 'website')
        throw new BadRequestException('Use the website refresh workflow for this source.');
      if (previous && previous.revision !== expectedRevision)
        throw new ConflictException('This source changed. Reload before editing.');
      if (previous) {
        const job = await manager
          .getRepository(IngestionJobEntity)
          .findOneBy({ sourceId: previous.id, revision: previous.revision, operation: 'ingest' });
        if (job && !['completed', 'failed', 'cancelled'].includes(job.status))
          throw new ConflictException(
            'Wait for the current update to finish, or remove this source.',
          );
      }
      const sourceId = existingId ?? randomUUID();
      const revision = (previous?.revision ?? 0) + 1;
      const objectKey = `workspaces/${workspaceId}/bots/${botId}/sources/${sourceId}/revisions/${revision}/original.${input.contentType === 'application/pdf' ? 'pdf' : 'txt'}`;
      await manager.getRepository(KnowledgeSourceEntity).save({
        id: sourceId,
        chatbotId: botId,
        kind: input.contentType === 'application/pdf' ? 'pdf' : 'text',
        name,
        config: { objectKey },
        revision,
        state: 'active',
      });
      await manager.getRepository(IngestionJobEntity).save({
        sourceId,
        revision,
        operation: 'ingest',
        status: 'awaiting_upload',
        input: {
          objectKey,
          contentType: input.contentType,
          expectedBytes: input.bytes,
          expiresAt: new Date(Date.now() + ingestionLimits.uploadTtlSeconds * 1000).toISOString(),
          profile: 'knowledge-v1',
          embeddingProfileKey: initialEmbeddingProfile.key,
        },
      });
      const upload = await this.storage.createUpload({
        key: objectKey,
        contentType: input.contentType,
        maximumBytes: input.bytes,
        expiresInSeconds: ingestionLimits.uploadTtlSeconds,
      });
      return { sourceId, upload };
    });
  }
  async upload(
    actor: Principal,
    workspaceId: string,
    botId: string,
    id: string,
    token: string,
    contentType: string,
    body: Readable,
  ) {
    const job = await this.scoped(actor, workspaceId, botId, true, async (manager) => {
      const source = await manager
        .getRepository(KnowledgeSourceEntity)
        .findOneBy({ id, chatbotId: botId, state: 'active' });
      if (!source) throw new NotFoundException('Source not found.');
      const jobs = manager.getRepository(IngestionJobEntity);
      const job = await jobs.findOne({
        where: { sourceId: id, revision: source.revision, operation: 'ingest' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!job || job.status !== 'awaiting_upload')
        throw new ConflictException('This upload is no longer available.');
      try {
        this.storage.verifyUpload(token, job.input.objectKey, contentType, job.input.expectedBytes);
      } catch {
        throw new ForbiddenException('Upload permission expired or mismatched.');
      }
      if (
        contentType !== job.input.contentType ||
        new Date(job.input.expiresAt).getTime() <= Date.now()
      )
        throw new BadRequestException('Upload expired. Remove this source and upload again.');
      job.status = 'uploading';
      job.leaseUntil = new Date(Date.now() + ingestionLimits.uploadTimeoutMs + 30000);
      return jobs.save(job);
    });
    try {
      await this.storage.receive(
        job.input.objectKey,
        body,
        job.input.contentType,
        job.input.expectedBytes,
        AbortSignal.timeout(ingestionLimits.uploadTimeoutMs),
      );
      await this.scoped(actor, workspaceId, botId, true, async (manager) => {
        const result = await manager
          .getRepository(IngestionJobEntity)
          .update(
            { id: job.id, status: 'uploading' },
            { status: 'queued', leaseUntil: null, availableAt: new Date() },
          );
        if (result.affected !== 1) throw new ConflictException('Upload cancelled.');
      });
    } catch (error) {
      await this.storage.remove([job.input.objectKey]);
      await this.scoped(actor, workspaceId, botId, true, async (manager) => {
        await manager
          .getRepository(IngestionJobEntity)
          .update(
            { id: job.id, status: 'uploading' },
            { status: 'failed', leaseUntil: null, lastError: 'UPLOAD_INTERRUPTED' },
          );
      }).catch(() => undefined);
      if (error instanceof ConflictException) throw error;
      throw new BadRequestException('Upload did not complete. Remove the source and upload again.');
    }
    return { message: 'Uploaded. Knowledge indexing queued.' };
  }
  async text(
    actor: Principal,
    workspaceId: string,
    botId: string,
    input: TextSourceDto,
    id?: string,
  ) {
    if (!input.content.trim()) throw new BadRequestException('Add some knowledge text.');
    if (id && input.expectedRevision === undefined)
      throw new BadRequestException('Reload the source before saving.');
    const body = Buffer.from(input.content, 'utf8');
    const intent = await this.create(
      actor,
      workspaceId,
      botId,
      { name: input.name, contentType: 'text/plain', bytes: body.length },
      id,
      input.expectedRevision,
    );
    await this.upload(
      actor,
      workspaceId,
      botId,
      intent.sourceId,
      intent.upload.headers['X-Upload-Token'] ?? '',
      'text/plain',
      Readable.from([body]),
    );
    return { id: intent.sourceId, message: 'Knowledge saved. Indexing queued.' };
  }
  detail(actor: Principal, workspaceId: string, botId: string, id: string) {
    return this.scoped(actor, workspaceId, botId, false, async (manager) => {
      const source = await manager
        .getRepository(KnowledgeSourceEntity)
        .findOneBy({ id, chatbotId: botId, state: 'active' });
      if (!source) throw new NotFoundException('Source not found.');
      const job = await manager
        .getRepository(IngestionJobEntity)
        .findOneBy({ sourceId: id, revision: source.revision, operation: 'ingest' });
      let content: string | null = null;
      if (source.kind === 'text' && job && (await this.storage.head(job.input.objectKey))) {
        const buffers: Buffer[] = [];
        for await (const chunk of this.storage.read(job.input.objectKey, AbortSignal.timeout(5000)))
          buffers.push(Buffer.from(chunk));
        content = Buffer.concat(buffers).toString('utf8');
      }
      const chunks = await manager.query<Array<{ ordinal: number; page: number; content: string }>>(
        'SELECT ordinal,page,content FROM knowledge_chunks WHERE source_id=$1 ORDER BY ordinal LIMIT 20',
        [id],
      );
      const counts = await manager.query<Array<{ total: number }>>(
        'SELECT count(*)::int AS total FROM knowledge_chunks WHERE source_id=$1',
        [id],
      );
      return {
        id: source.id,
        name: source.name,
        kind: source.kind,
        revision: source.revision,
        activeRevision: source.activeRevision,
        content: content && content.length <= 24000 ? content : null,
        textTooLarge: !!content && content.length > 24000,
        chunkCount: counts[0]?.total ?? 0,
        chunks,
        job: job ? { status: job.status, error: job.lastError } : null,
      };
    });
  }
  retry(actor: Principal, workspaceId: string, botId: string, id: string) {
    return this.scoped(actor, workspaceId, botId, true, async (manager) => {
      const source = await manager
        .getRepository(KnowledgeSourceEntity)
        .findOneBy({ id, chatbotId: botId });
      if (!source) throw new NotFoundException('Source not found.');
      const jobs = manager.getRepository(IngestionJobEntity);
      const job = await jobs.findOne({
        where: {
          sourceId: id,
          revision: source.revision,
          operation: source.state === 'deleting' ? 'purge' : 'ingest',
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!job || job.status !== 'failed' || !retryableErrors.includes(job.lastError ?? ''))
        throw new BadRequestException('This source cannot be retried. Remove it and upload again.');
      job.status = 'queued';
      job.lastError = null;
      job.availableAt = new Date();
      job.leaseUntil = null;
      await jobs.save(job);
      return { message: 'Retry queued.' };
    });
  }
  remove(actor: Principal, workspaceId: string, botId: string, id: string) {
    return this.scoped(actor, workspaceId, botId, true, async (manager) => {
      const sources = manager.getRepository(KnowledgeSourceEntity);
      const source = await sources.findOneBy({ id, chatbotId: botId });
      if (!source) throw new NotFoundException('Source not found.');
      if (source.state === 'deleting') return { message: 'Source removal already queued.' };
      await sources.update(id, { state: 'deleting' });
      const leases = await manager.query<Array<{ lease_until: Date | null }>>(
        "SELECT lease_until FROM ingestion_jobs WHERE source_id=$1 AND status IN ('uploading','running') FOR UPDATE",
        [id],
      );
      const availableAt = new Date(
        Math.max(
          Date.now(),
          ...leases.map((row) => (row.lease_until?.getTime() ?? Date.now()) + 30000),
        ),
      );
      await manager.query(
        "UPDATE ingestion_jobs SET status='cancelled',lease_until=NULL WHERE source_id=$1 AND operation='ingest' AND status NOT IN ('completed','failed','cancelled')",
        [id],
      );
      await manager.getRepository(IngestionJobEntity).upsert(
        {
          sourceId: id,
          revision: source.revision,
          operation: 'purge',
          status: 'queued',
          availableAt,
          input: {
            objectKey: source.config.objectKey,
            contentType: source.kind === 'pdf' ? 'application/pdf' : 'text/plain',
            expectedBytes: 0,
            expiresAt: new Date().toISOString(),
            profile: 'upload-validation-v1',
          },
          lastError: null,
          leaseUntil: null,
        },
        { conflictPaths: ['sourceId', 'revision', 'operation'] },
      );
      return { message: 'Source removal queued.' };
    });
  }
}
