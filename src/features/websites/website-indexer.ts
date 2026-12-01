import { Inject, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { load } from 'cheerio';
import robotsParser from 'robots-parser';
import { XMLParser } from 'fast-xml-parser';
import { LocalObjectStorage } from '../../core/storage/local-object-storage';
import type { WebsiteManifest, WebsiteOutcome } from '../../contracts/website';
import type { IngestionInput } from '../ingestion/ingestion.constants';
import { IngestionError } from '../ingestion/ingestion-error';
import { chunkDocument } from '../ingestion/text-chunker';
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../ai-providers/interfaces/ai-provider.port';
import { initialEmbeddingProfile } from '../ai-providers/model-registry';
import { CrawlFetcher } from './crawl-fetcher';
import { crawlerAgent, websiteUrl, permittedPage } from './website-policy';

type Chunk = { ordinal: number; page: number; content: string; embedding: number[] };
interface Page {
  page: number;
  url: string;
  content_hash: string;
}
@Injectable()
export class WebsiteIndexer {
  constructor(
    private readonly fetcher: CrawlFetcher,
    private readonly storage: LocalObjectStorage,
    private readonly database: DataSource,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
  ) {}
  async prepare(
    input: IngestionInput,
    prefix: string,
    revision: number,
    attempt: number,
    signal: AbortSignal,
  ) {
    const config = input.website;
    if (!config || !['website-discovery-v1', 'website-v1'].includes(input.profile))
      throw new IngestionError('UNSUPPORTED_PROFILE');
    const parts = prefix.split('/'),
      workspaceId = parts[1]!,
      chatbotId = parts[3]!,
      sourceId = parts[5]!;
    const context = {
      workspaceId,
      chatbotId,
      operationKey: `${sourceId}:${revision}:${new Date().toISOString().slice(0, 10)}`,
    };
    const get = (url: string, allowed?: (url: URL) => boolean) =>
      this.fetcher.get(url, config.url, context, signal, allowed);
    const robots = await get(new URL('/robots.txt', config.url).href);
    if (robots.status !== 404 && (robots.status < 200 || robots.status >= 300))
      throw new IngestionError('WEBSITE_ROBOTS_UNAVAILABLE');
    const policy = robotsParser(robots.url, robots.status === 404 ? '' : robots.body);
    const allowed = (url: URL) =>
      policy.isAllowed(new URL(url.pathname + url.search, robots.url).href, crawlerAgent) === true;
    const delay = policy.getCrawlDelay(crawlerAgent) ?? policy.getCrawlDelay('*') ?? 1;
    if (!Number.isFinite(delay) || delay > 10) throw new IngestionError('WEBSITE_ROBOTS_DELAY');
    const wait = () => pause(Math.max(1, delay) * 1000, undefined, { signal });
    const warnings: string[] = [];
    const old = await this.database.transaction(async (m) => {
      await m.query("SELECT set_config('app.ingestion_source',$1,true)", [sourceId]);
      await m.query('SET LOCAL ROLE ai_saas_ingestion');
      const pages = await m.query<Page[]>(
        'SELECT p.page,p.url,p.content_hash FROM website_pages p JOIN knowledge_sources s ON s.id=p.source_id AND s.active_revision=p.revision WHERE p.source_id=$1',
        [sourceId],
      );
      const chunks =
        input.profile === 'website-discovery-v1'
          ? []
          : await m.query<Chunk[]>(
              'SELECT c.ordinal,c.page,c.content,c.embedding FROM knowledge_chunks c JOIN knowledge_sources s ON s.id=c.source_id AND s.active_revision=c.revision WHERE c.source_id=$1 ORDER BY c.ordinal',
              [sourceId],
            );
      return { pages, chunks };
    });
    const manifest: WebsiteManifest = {
      version: 1,
      phase: input.profile === 'website-discovery-v1' ? 'discovery' : 'index',
      urls: [],
      outcomes: [],
      warnings,
      createdAt: new Date().toISOString(),
    };
    const chunks: Chunk[] = [],
      pages: Page[] = [];
    if (manifest.phase === 'discovery') {
      const urls = new Set<string>();
      const add = (value: string, base = config.url) => {
        try {
          const url = websiteUrl(value, base).href;
          if (urls.size < 100 && permittedPage(url, config) && allowed(new URL(url))) urls.add(url);
        } catch {
          /* Ignore out-of-scope links. */
        }
      };
      add(config.url);
      if (allowed(new URL(config.url))) {
        await wait();
        const home = await get(config.url, allowed);
        if (
          home.status >= 200 &&
          home.status < 300 &&
          /text\/html|application\/xhtml\+xml/i.test(home.contentType)
        ) {
          const $ = load(home.body);
          $('a[href]')
            .slice(0, 500)
            .each((_i, a) => add($(a).attr('href') ?? '', home.url));
        } else warnings.push('HOME_UNAVAILABLE');
      }
      const maps = [...policy.getSitemaps(), new URL('/sitemap.xml', config.url).href];
      const seen = new Set<string>();
      for (let i = 0; i < maps.length && seen.size < 3; i++) {
        let url: string;
        try {
          url = websiteUrl(maps[i]!, config.url).href;
        } catch {
          continue;
        }
        if (seen.has(url) || !allowed(new URL(url))) continue;
        seen.add(url);
        try {
          await wait();
          const xml = await get(url, allowed);
          if (xml.status !== 200 || /<!DOCTYPE|<!ENTITY/i.test(xml.body)) continue;
          const tree: unknown = new XMLParser({
            ignoreAttributes: true,
            processEntities: true,
          }).parse(xml.body);
          let visited = 0;
          const walk = (value: unknown, index = false) => {
            if (++visited > 10000) return;
            if (Array.isArray(value)) {
              for (const child of value) walk(child, index);
              return;
            }
            if (!value || typeof value !== 'object') return;
            for (const [key, child] of Object.entries(value)) {
              if (key === 'loc' && typeof child === 'string') {
                if (index && maps.length < 10) maps.push(child);
                else add(child);
              } else walk(child, index || key === 'sitemapindex');
            }
          };
          walk(tree);
        } catch {
          warnings.push('SITEMAP_UNAVAILABLE');
        }
      }
      // Existing pages remain selectable even when discovery no longer lists them.
      for (const p of old.pages) if (urls.size < 120) urls.add(p.url);
      manifest.urls = [...urls];
      if (!manifest.urls.length) throw new IngestionError('WEBSITE_NO_PAGES');
    } else {
      const selected = config.selectedUrls ?? [];
      if (!selected.length || selected.length > config.maximumPages || selected.length > 20)
        throw new IngestionError('WEBSITE_SELECTION_INVALID');
      const pagesByUrl = new Map(old.pages.map((p) => [p.url, p]));
      const chunksByPage = new Map<number, Chunk[]>();
      for (const chunk of old.chunks) {
        const group = chunksByPage.get(chunk.page);
        if (group) group.push(chunk);
        else chunksByPage.set(chunk.page, [chunk]);
      }
      // Reserve capacity for pages still to be visited, including failed refreshes.
      const remainingOldPages = new Set(
        old.pages.filter((p) => selected.includes(p.url)).map((p) => p.page),
      );
      let retainedCapacity = 0;
      for (const page of remainingOldPages) retainedCapacity += chunksByPage.get(page)?.length ?? 0;
      const remainingSelections = new Map<string, number>();
      for (const url of selected)
        remainingSelections.set(url, (remainingSelections.get(url) ?? 0) + 1);
      const hashes = new Set<string>();
      for (const [index, url] of selected.entries()) {
        signal.throwIfAborted();
        const page = index + 1,
          previous = pagesByUrl.get(url);
        const remaining = (remainingSelections.get(url) ?? 1) - 1;
        remainingSelections.set(url, remaining);
        if (previous && remaining === 0 && remainingOldPages.delete(previous.page))
          retainedCapacity -= chunksByPage.get(previous.page)?.length ?? 0;
        let outcome: WebsiteOutcome = { url, status: 'failed' };
        const retain = (error: string) => {
          outcome = { url, status: previous ? 'retained' : 'failed', error };
          if (previous) {
            pages.push({ ...previous, page });
            chunks.push(...(chunksByPage.get(previous.page) ?? []).map((c) => ({ ...c, page })));
          }
        };
        try {
          if (!permittedPage(url, config) || !allowed(new URL(url)))
            throw new IngestionError('WEBSITE_ROBOTS_BLOCKED');
          await wait();
          const response = await get(
            url,
            (destination) => allowed(destination) && permittedPage(destination.href, config),
          );
          if (response.status < 200 || response.status >= 300)
            throw new IngestionError('WEBSITE_HTTP_ERROR');
          if (!/text\/html|application\/xhtml\+xml/i.test(response.contentType))
            throw new IngestionError('WEBSITE_NOT_HTML');
          const $ = load(response.body);
          $(
            'script,style,nav,header,footer,aside,form,template,noscript,[hidden],[aria-hidden="true"]',
          ).remove();
          const main = $('main,article').first();
          const text = (main.length ? main : $('body')).text().replace(/\s+/g, ' ').trim();
          if (text.length < 30) throw new IngestionError('WEBSITE_EMPTY_PAGE');
          if (Buffer.byteLength(text) > 24000) throw new IngestionError('WEBSITE_PAGE_TOO_LARGE');
          const hash = createHash('sha256').update(text).digest('hex');
          if (hashes.has(hash)) {
            outcome = { url, status: 'duplicate' };
          } else {
            const pageChunks =
              previous?.content_hash === hash
                ? (chunksByPage.get(previous.page) ?? []).map((c) => ({ ...c, page }))
                : chunkDocument([{ page, text }]).map((c) => ({ ...c, embedding: [] as number[] }));
            if (chunks.length + pageChunks.length + retainedCapacity > 320)
              throw new IngestionError('WEBSITE_PAGE_TOO_LARGE');
            if (previous?.content_hash !== hash) {
              const embedded = await this.embeddings.embed({
                profileKey: initialEmbeddingProfile.key,
                texts: pageChunks.map((c) => c.content),
                signal,
                usage: {
                  workspaceId,
                  chatbotId,
                  operationKey:
                    'knowledge:' +
                    createHash('sha256')
                      .update(sourceId + ':' + url + ':' + hash + ':' + initialEmbeddingProfile.key)
                      .digest('hex'),
                },
              });
              if (
                embedded.vectors.length !== pageChunks.length ||
                embedded.vectors.some(
                  (v) =>
                    v.length !== 1536 ||
                    !v.every((n) => Number.isFinite(n) && Math.abs(n) <= 3.402823466e38) ||
                    !v.some((n) => n !== 0),
                )
              )
                throw new IngestionError('INVALID_EMBEDDING_RESPONSE');
              pageChunks.forEach((c, i) => {
                c.embedding = embedded.vectors[i]!;
              });
            }
            chunks.push(...pageChunks);
            hashes.add(hash);
            pages.push({ page, url, content_hash: hash });
            outcome = { url, status: previous?.content_hash === hash ? 'unchanged' : 'indexed' };
          }
        } catch (error) {
          if (signal.aborted) throw error;
          retain(
            error instanceof IngestionError
              ? error.code
              : error && typeof error === 'object' && 'code' in error
                ? String(error.code)
                : 'WEBSITE_FETCH_FAILED',
          );
        }
        manifest.outcomes.push(outcome);
      }
      manifest.urls = selected;
    }
    const outputKey = `${prefix}/revisions/${revision}/website-${attempt}.json`;
    await this.storage.put({
      key: outputKey,
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify(manifest)),
    });
    return {
      outputKey,
      chunks: chunks.map((c, ordinal) => ({ ...c, ordinal })),
      websitePages: pages,
      discovery: manifest.phase === 'discovery',
    };
  }
}
