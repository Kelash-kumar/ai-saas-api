import type { DocumentPage } from './document-parser';
import { IngestionError } from './ingestion-error';

export interface TextChunk {
  ordinal: number;
  page: number;
  content: string;
}
/** UTF-8 byte bounds conservatively fit the model token limit for Urdu as well as English. */
export function chunkDocument(pages: DocumentPage[]): TextChunk[] {
  const chunks: TextChunk[] = [];
  for (const page of pages) {
    const characters = Array.from(page.text);
    let start = 0;
    while (start < characters.length) {
      let end = start,
        bytes = 0,
        boundary = 0;
      while (end < characters.length) {
        const size = Buffer.byteLength(characters[end] ?? '', 'utf8');
        if (bytes + size > 2000) break;
        bytes += size;
        if (bytes >= 1200 && /\s/.test(characters[end] ?? '')) boundary = end + 1;
        end++;
      }
      if (end < characters.length && boundary > start) end = boundary;
      const content = characters.slice(start, end).join('').trim();
      if (content) {
        chunks.push({ ordinal: chunks.length, page: page.page, content });
        if (chunks.length > 320) throw new IngestionError('DOCUMENT_TOO_LARGE');
      }
      if (end >= characters.length) break;
      let next = end,
        overlap = 0;
      while (next > start + 1 && overlap < 200) {
        next--;
        overlap += Buffer.byteLength(characters[next] ?? '', 'utf8');
      }
      start = Math.max(start + 1, next);
    }
  }
  if (!chunks.length) throw new IngestionError('EMPTY_DOCUMENT');
  return chunks;
}
