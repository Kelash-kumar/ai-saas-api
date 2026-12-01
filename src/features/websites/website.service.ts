import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { ChatbotRepository } from '../chatbots/chatbot.repository';
import { KnowledgeSourceEntity } from '../knowledge/entities/knowledge-source.entity';
import { IngestionJobEntity } from '../ingestion/entities/ingestion-job.entity';
import { LocalObjectStorage } from '../../core/storage/local-object-storage';
import type { WebsiteConfig, WebsiteManifest } from '../../contracts/website';
import { initialEmbeddingProfile } from '../ai-providers/model-registry';
import { websiteUrl, permittedPage } from './website-policy';
import { readPrivateJson } from './crawl-fetcher';
import type { WebsiteCreateDto, WebsiteSelectDto } from './website.dto';
@Injectable()
export class WebsiteService {
  constructor(
    private readonly access: WorkspaceAccess,
    private readonly storage: LocalObjectStorage,
  ) {}
  private scope<T>(
    a: Principal,
    w: string,
    b: string,
    write: boolean,
    work: (m: EntityManager) => Promise<T>,
  ) {
    return this.access.scoped(a, w, false, async (repo, _w, role) => {
      if (write && role === 'viewer')
        throw new ForbiddenException('Viewers cannot change website knowledge.');
      await new ChatbotRepository(repo.manager, w).require(b, write);
      return work(repo.manager);
    });
  }
  private async source(m: EntityManager, b: string, id: string) {
    const s = await m
      .getRepository(KnowledgeSourceEntity)
      .findOneBy({ id, chatbotId: b, kind: 'website', state: 'active' });
    if (!s?.config.website) throw new NotFoundException('Website source not found.');
    return s;
  }
  private queue(
    m: EntityManager,
    w: string,
    b: string,
    s: KnowledgeSourceEntity,
    config: WebsiteConfig,
    discovery: boolean,
  ) {
    const key = `workspaces/${w}/bots/${b}/sources/${s.id}/revisions/${s.revision}/website.json`;
    s.config = { objectKey: key, website: config };
    return (async () => {
      await m.getRepository(KnowledgeSourceEntity).save(s);
      await m.getRepository(IngestionJobEntity).save({
        sourceId: s.id,
        revision: s.revision,
        operation: 'ingest',
        status: 'queued',
        input: {
          objectKey: key,
          contentType: 'text/plain',
          expectedBytes: 0,
          expiresAt: new Date().toISOString(),
          profile: discovery ? 'website-discovery-v1' : 'website-v1',
          embeddingProfileKey: initialEmbeddingProfile.key,
          website: config,
        },
      });
      return { id: s.id, revision: s.revision };
    })();
  }
  create(a: Principal, w: string, b: string, input: WebsiteCreateDto) {
    let url: string;
    try {
      url = websiteUrl(input.url).href;
    } catch {
      throw new BadRequestException(
        'Use a public HTTP(S) website URL without credentials, secret query parameters or custom ports.',
      );
    }
    const rules = (values: string[]) => [
      ...new Set(values.map((v) => v.trim().replace(/\/$/, '') || '/')),
    ];
    const includePaths = rules(input.includePaths),
      excludePaths = rules(input.excludePaths);
    if (
      [...includePaths, ...excludePaths].some(
        (v) => !v.startsWith('/') || v.includes('..') || /[?#\\%]/.test(v),
      )
    )
      throw new BadRequestException('Use path prefixes such as /docs or /help.');
    return this.scope(a, w, b, true, async (m) => {
      if ((await m.getRepository(KnowledgeSourceEntity).countBy({ chatbotId: b })) >= 100)
        throw new ConflictException('Source limit reached.');
      const existing = await m.query<Array<{ id: string }>>(
        "SELECT id FROM knowledge_sources WHERE chatbot_id=$1 AND kind='website' AND state='active' AND config->'website'->>'url'=$2",
        [b, url],
      );
      if (existing[0])
        throw new ConflictException('This website already exists. Open it to refresh.');
      const s = m.getRepository(KnowledgeSourceEntity).create({
        id: randomUUID(),
        chatbotId: b,
        kind: 'website',
        name: new URL(url).hostname,
        revision: 1,
        state: 'active',
      });
      return this.queue(
        m,
        w,
        b,
        s,
        { url, includePaths, excludePaths, maximumPages: input.maximumPages },
        true,
      );
    });
  }
  detail(a: Principal, w: string, b: string, id: string) {
    return this.scope(a, w, b, false, async (m) => {
      const s = await this.source(m, b, id),
        job = await m
          .getRepository(IngestionJobEntity)
          .findOneBy({ sourceId: id, revision: s.revision, operation: 'ingest' });
      const active = await m.query<Array<{ url: string }>>(
        'SELECT url FROM website_pages WHERE source_id=$1 AND revision=$2 ORDER BY page',
        [id, s.activeRevision ?? 0],
      );
      const manifest = job?.outputKey
        ? await readPrivateJson<WebsiteManifest>(this.storage, job.outputKey)
        : null;
      return {
        id,
        revision: s.revision,
        activeRevision: s.activeRevision,
        config: s.config.website!,
        job: {
          status: job?.status ?? 'failed',
          error: job?.lastError ?? null,
          profile: job?.input.profile ?? '',
        },
        manifest,
        activeUrls: active.map((p) => p.url),
      };
    });
  }
  discover(a: Principal, w: string, b: string, id: string, expected: number) {
    return this.scope(a, w, b, true, async (m) => {
      const s = await this.source(m, b, id);
      await this.idle(m, s, expected);
      s.revision++;
      return this.queue(m, w, b, s, s.config.website!, true);
    });
  }
  select(a: Principal, w: string, b: string, id: string, input: WebsiteSelectDto) {
    return this.scope(a, w, b, true, async (m) => {
      const s = await this.source(m, b, id),
        job = await this.idle(m, s, input.expectedRevision);
      if (
        job?.status !== 'completed' ||
        job.input.profile !== 'website-discovery-v1' ||
        !job.outputKey
      )
        throw new ConflictException('Complete page discovery before selecting pages.');
      const manifest = await readPrivateJson<WebsiteManifest>(this.storage, job.outputKey),
        config = s.config.website!;
      const urls = input.urls.map((u) => {
        try {
          return websiteUrl(u).href;
        } catch {
          throw new BadRequestException('Invalid page selection.');
        }
      });
      if (
        new Set(urls).size !== urls.length ||
        urls.length > config.maximumPages ||
        urls.some((u) => !manifest.urls.includes(u) || !permittedPage(u, config))
      )
        throw new BadRequestException(
          'Select discovered pages within the page cap and path rules.',
        );
      const old = await m.query<Array<{ url: string }>>(
        'SELECT url FROM website_pages WHERE source_id=$1 AND revision=$2',
        [id, s.activeRevision ?? 0],
      );
      if (old.some((p) => !urls.includes(p.url)) && !input.confirmRemovals)
        throw new BadRequestException('Confirm the previewed removals before indexing.');
      s.revision++;
      return this.queue(m, w, b, s, { ...config, selectedUrls: urls }, false);
    });
  }
  private async idle(m: EntityManager, s: KnowledgeSourceEntity, expected: number) {
    if (s.revision !== expected)
      throw new ConflictException('This source changed. Refresh before continuing.');
    const job = await m
      .getRepository(IngestionJobEntity)
      .findOneBy({ sourceId: s.id, revision: s.revision, operation: 'ingest' });
    if (job && !['completed', 'failed', 'cancelled'].includes(job.status))
      throw new ConflictException('Wait for the current website job to finish.');
    return job;
  }
}
