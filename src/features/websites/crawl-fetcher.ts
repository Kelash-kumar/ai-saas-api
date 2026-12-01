import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { LocalObjectStorage } from '../../core/storage/local-object-storage';
import { UsageAccounting, type UsageContext } from '../usage/usage-accounting.service';
import { UsageError } from '../usage/usage-error';
import { IngestionError } from '../ingestion/ingestion-error';
import { SafeWebsiteFetcher, type WebsiteResponse } from './safe-website-fetcher';
export async function readPrivateJson<T>(storage: LocalObjectStorage, key: string): Promise<T> {
  const meta = await storage.head(key);
  if (!meta || meta.bytes > 2097152) throw new IngestionError('WEBSITE_MANIFEST_UNAVAILABLE');
  const data: Buffer[] = [];
  let size = 0;
  for await (const part of storage.read(key, AbortSignal.timeout(10000))) {
    size += part.length;
    if (size > 2097152) throw new IngestionError('WEBSITE_MANIFEST_UNAVAILABLE');
    data.push(Buffer.from(part));
  }
  return JSON.parse(Buffer.concat(data).toString('utf8')) as T;
}
@Injectable()
export class CrawlFetcher {
  constructor(
    private readonly network: SafeWebsiteFetcher,
    private readonly accounting: UsageAccounting,
    private readonly storage: LocalObjectStorage,
  ) {}
  async get(
    url: string,
    root: string,
    context: UsageContext,
    signal: AbortSignal,
    allowed?: (url: URL) => boolean,
  ): Promise<WebsiteResponse> {
    if (allowed && !allowed(new URL(url))) throw new IngestionError('WEBSITE_ROBOTS_BLOCKED');
    const admitted = await this.accounting.admit({
      ...context,
      operationKey:
        'crawl:' +
        createHash('sha256')
          .update(context.operationKey + ':' + url)
          .digest('hex'),
      fingerprint: createHash('sha256')
        .update(JSON.stringify([url, root]))
        .digest('hex'),
      kind: 'website_crawl',
      modelKey: 'http:crawl-pilot-v1',
      price: { version: 'crawl-pilot-free-v1', input: 0, output: 0 },
      inputTokens: 0,
      outputTokens: 0,
    });
    const [sourceId, revision] = context.operationKey.split(':');
    const op = admitted.operation,
      key = `workspaces/${context.workspaceId}/bots/${context.chatbotId}/sources/${sourceId}/revisions/${revision}/crawl-${op.id}.json`;
    if (!admitted.fresh) {
      if (await this.storage.head(key)) {
        const saved = await readPrivateJson<{ response?: WebsiteResponse; error?: string }>(
          this.storage,
          key,
        );
        await this.accounting.finish(op, { inputTokens: 0, outputTokens: 0, resultKey: key });
        if (saved.response) return saved.response;
        throw new IngestionError(saved.error ?? 'WEBSITE_FETCH_FAILED');
      }
      throw new UsageError(
        'USAGE_UNCERTAIN',
        'A previous fetch has no saved receipt. Start a fresh discovery to retry.',
        409,
      );
    }
    let saved: { response?: WebsiteResponse; error?: string };
    try {
      signal.throwIfAborted();
      await this.accounting.dispatch(op);
      saved = { response: await this.network.get(url, root, signal, allowed) };
    } catch (error) {
      saved = { error: error instanceof IngestionError ? error.code : 'WEBSITE_FETCH_FAILED' };
    }
    // Fetching is free in the pilot. Cache errors too, bounding network work across job retries.
    try {
      await this.storage.put({
        key,
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify(saved)),
      });
      await this.accounting.finish(op, { inputTokens: 0, outputTokens: 0, resultKey: key });
    } catch (error) {
      await this.accounting.finish(op, { unused: true }).catch(() => undefined);
      throw error;
    }
    if (saved.response) return saved.response;
    throw new IngestionError(saved.error ?? 'WEBSITE_FETCH_FAILED');
  }
}
