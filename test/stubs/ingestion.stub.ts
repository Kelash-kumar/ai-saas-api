import { createHash } from 'node:crypto';
import type {
  CrawlRequest,
  CrawlResult,
  DocumentParser,
  WebsiteCrawler,
} from '../../src/features/ingestion/interfaces/ingestion.port';
import type { ObjectStorage, StoredObject } from '../../src/core/storage/object-storage.port';

export class StubWebsiteCrawler implements WebsiteCrawler {
  constructor(private readonly pages: ReadonlyArray<{ url: string; content: string }>) {}
  async *crawl(request: CrawlRequest): AsyncIterable<CrawlResult> {
    let bytes = 0;
    for (const page of this.pages.slice(0, request.maximumPages)) {
      request.signal.throwIfAborted();
      bytes += Buffer.byteLength(page.content);
      if (bytes > request.maximumBytes) throw new Error('Stub crawl size exceeded');
      await Promise.resolve();
      yield {
        ok: true,
        url: page.url,
        title: 'Synthetic fixture',
        content: page.content,
        contentHash: createHash('sha256').update(page.content).digest('hex'),
      };
    }
  }
}

/** Parses plain fixture text only; deliberately does not pretend to parse PDFs. */
export class StubTextParser implements DocumentParser {
  async parse(input: Parameters<DocumentParser['parse']>[0]) {
    if (input.contentType !== 'text/plain') throw new Error('PDF requires a real parser adapter');
    const chunks: Buffer[] = [];
    for await (const chunk of input.body) {
      input.signal.throwIfAborted();
      chunks.push(Buffer.from(chunk));
    }
    input.signal.throwIfAborted();
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text.trim() || input.maximumPages < 1) throw new Error('Empty fixture document');
    return { pages: [{ page: 1, text }], requiresOcr: false };
  }
}

/** Private in-memory fixture store; no network listener or signed-upload emulation. */
export class MemoryObjectStorage implements ObjectStorage {
  private readonly objects = new Map<string, { body: Uint8Array; contentType: string }>();
  createUpload(): ReturnType<ObjectStorage['createUpload']> {
    return Promise.reject(new Error('Signed uploads require a real storage adapter'));
  }
  head(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);
    return Promise.resolve(
      object ? { key, bytes: object.body.byteLength, contentType: object.contentType } : null,
    );
  }
  async *read(key: string, signal: AbortSignal): AsyncIterable<Uint8Array> {
    signal.throwIfAborted();
    const object = this.objects.get(key);
    if (!object) throw new Error('Fixture object not found');
    await Promise.resolve();
    signal.throwIfAborted();
    yield object.body.slice();
  }
  put(input: Parameters<ObjectStorage['put']>[0]): Promise<StoredObject> {
    this.objects.set(input.key, {
      body: Uint8Array.from(input.body),
      contentType: input.contentType,
    });
    return Promise.resolve({
      key: input.key,
      bytes: input.body.byteLength,
      contentType: input.contentType,
    });
  }
  remove(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key);
    return Promise.resolve();
  }
}
