export const WEBSITE_CRAWLER = Symbol('WEBSITE_CRAWLER');
export const DOCUMENT_PARSER = Symbol('DOCUMENT_PARSER');
export interface CrawlRequest {
  url: string;
  includePaths: readonly string[];
  excludePaths: readonly string[];
  maximumPages: number;
  maximumBytes: number;
  signal: AbortSignal;
}
export type CrawlResult =
  | { ok: true; url: string; title: string; content: string; contentHash: string }
  | { ok: false; url: string; code: 'FETCH_FAILED' | 'ROBOTS_BLOCKED' | 'OUT_OF_SCOPE' };
/** Enforces egress policy on redirects/subresources, not just the initial URL. */
export interface WebsiteCrawler {
  crawl(request: CrawlRequest): AsyncIterable<CrawlResult>;
}
export interface DocumentParser {
  parse(input: {
    body: AsyncIterable<Uint8Array>;
    contentType: 'application/pdf' | 'text/plain';
    maximumPages: number;
    signal: AbortSignal;
  }): Promise<{ pages: Array<{ page: number; text: string }>; requiresOcr: boolean }>;
}
