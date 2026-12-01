import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { WebsiteManifest } from '../../contracts/website';
import type { LocalObjectStorage } from '../../core/storage/local-object-storage';
import type { EmbeddingProvider } from '../ai-providers/interfaces/ai-provider.port';
import type { IngestionInput } from '../ingestion/ingestion.constants';
import type { CrawlFetcher } from './crawl-fetcher';
import { WebsiteIndexer } from './website-indexer';

jest.mock('node:timers/promises', () => ({ setTimeout: () => Promise.resolve() }));

const root = 'https://example.com/';
const prefix = 'workspaces/workspace/bots/bot/sources/source';
const text = 'A useful knowledge page with enough text to be indexed correctly.';
const hash = createHash('sha256').update(text).digest('hex');
const page = (url: string, number: number) => ({ url, page: number, content_hash: hash });
const chunk = (number: number, ordinal = 0) => ({
  page: number,
  ordinal,
  content: text,
  embedding: [number],
});

function fixture(pages = [page(root, 1)], chunks = [chunk(1)]) {
  const query = jest.fn((sql: string) => {
    if (sql.includes('FROM website_pages')) return Promise.resolve(pages);
    if (sql.includes('FROM knowledge_chunks')) return Promise.resolve(chunks);
    return Promise.resolve([]);
  });
  const database = {
    transaction: (work: (manager: { query: typeof query }) => unknown) => work({ query }),
  };
  const put = jest
    .fn<Promise<void>, [Parameters<LocalObjectStorage['put']>[0]]>()
    .mockResolvedValue(undefined);
  const embed = jest.fn((input: Parameters<EmbeddingProvider['embed']>[0]) =>
    Promise.resolve({
      vectors: input.texts.map(() => Array<number>(1536).fill(0.1)),
      inputTokens: 1,
    }),
  );
  const get = jest.fn((url: string) =>
    Promise.resolve({
      url,
      status: url.endsWith('robots.txt') || url.endsWith('sitemap.xml') ? 404 : 200,
      contentType: 'text/html',
      body: url.endsWith('robots.txt') ? '' : `<main>${text}</main>`,
    }),
  );
  const indexer = new WebsiteIndexer(
    { get } as unknown as CrawlFetcher,
    { put } as unknown as LocalObjectStorage,
    database as unknown as DataSource,
    { embed },
  );
  const run = (profile: IngestionInput['profile'], selectedUrls = [root]) =>
    indexer.prepare(
      {
        objectKey: '',
        contentType: 'text/plain',
        expectedBytes: 0,
        expiresAt: '',
        profile,
        website: { url: root, includePaths: [], excludePaths: [], maximumPages: 20, selectedUrls },
      },
      prefix,
      2,
      1,
      new AbortController().signal,
    );
  const manifest = () => JSON.parse(put.mock.calls[0]![0].body.toString()) as WebsiteManifest;
  return { run, query, get, put, embed, manifest };
}

describe('website indexing reuse', () => {
  it('discovers existing URLs without loading stored chunks or embeddings', async () => {
    const f = fixture([page(root + 'old', 1)]);
    const result = await f.run('website-discovery-v1');
    expect(result.discovery).toBe(true);
    expect(result.chunks).toEqual([]);
    expect(f.query.mock.calls.some(([sql]) => sql.includes('FROM knowledge_chunks'))).toBe(false);
    expect(f.manifest().urls).toContain(root + 'old');
    expect(f.embed).not.toHaveBeenCalled();
  });

  it('reuses unchanged embeddings and remaps page numbers after selection order changes', async () => {
    const f = fixture([page(root + 'a', 1), page(root + 'b', 2)], [chunk(1), chunk(2)]);
    const result = await f.run('website-v1', [root + 'b', root + 'a']);
    // Equal content is intentionally deduplicated, preserving the first selected page.
    expect(result.chunks).toEqual([{ ...chunk(2), page: 1, ordinal: 0 }]);
    expect(result.websitePages).toEqual([page(root + 'b', 1)]);
    expect(f.embed).not.toHaveBeenCalled();
  });

  it('retains stored chunks when a refresh fails', async () => {
    const f = fixture([page(root + 'a', 7)], [chunk(7)]);
    f.get.mockImplementation((url: string) =>
      Promise.resolve({
        url,
        status: 404,
        contentType: 'text/html',
        body: '',
      }),
    );
    const result = await f.run('website-v1', [root + 'a']);
    expect(result.chunks).toEqual([{ ...chunk(7), page: 1, ordinal: 0 }]);
    expect(result.websitePages).toEqual([page(root + 'a', 1)]);
    expect(f.embed).not.toHaveBeenCalled();
  });

  it('reserves capacity for later pages before paying for new embeddings', async () => {
    const oldChunks = Array.from({ length: 320 }, (_, i) => chunk(7, i));
    const f = fixture([page(root + 'old', 7)], oldChunks);
    const result = await f.run('website-v1', [root + 'new', root + 'old']);
    expect(result.chunks).toHaveLength(320);
    expect(result.chunks.every((c) => c.page === 2)).toBe(true);
    expect(f.embed).not.toHaveBeenCalled();
    expect(f.manifest().outcomes[0]).toMatchObject({
      status: 'failed',
      error: 'WEBSITE_PAGE_TOO_LARGE',
    });
  });
});
