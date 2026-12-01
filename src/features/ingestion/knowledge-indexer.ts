import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { LocalObjectStorage } from '../../core/storage/local-object-storage';
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../ai-providers/interfaces/ai-provider.port';
import { initialEmbeddingProfile } from '../ai-providers/model-registry';
import type { IngestionInput } from './ingestion.constants';
import { DocumentParser } from './document-parser';
import { chunkDocument } from './text-chunker';
import { IngestionError } from './ingestion-error';

@Injectable()
export class KnowledgeIndexer {
  constructor(
    private readonly storage: LocalObjectStorage,
    private readonly parser: DocumentParser,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
  ) {}
  async prepare(
    input: IngestionInput,
    prefix: string,
    revision: number,
    attempt: number,
    signal: AbortSignal,
  ) {
    if (
      input.profile !== 'knowledge-v1' ||
      input.embeddingProfileKey !== initialEmbeddingProfile.key
    )
      throw new IngestionError('UNSUPPORTED_PROFILE');
    const metadata = await this.storage.head(input.objectKey);
    if (!metadata) throw new IngestionError('UPLOAD_MISSING');
    if (
      metadata.bytes !== input.expectedBytes ||
      metadata.contentType !== input.contentType ||
      metadata.bytes > 10485760
    )
      throw new IngestionError('INVALID_FILE');
    const buffers: Buffer[] = [];
    let bytes = 0;
    const hash = createHash('sha256');
    for await (const part of this.storage.read(input.objectKey, signal)) {
      bytes += part.byteLength;
      if (bytes > input.expectedBytes) throw new IngestionError('INVALID_FILE');
      buffers.push(Buffer.from(part));
      hash.update(part);
    }
    if (bytes !== input.expectedBytes) throw new IngestionError('INVALID_FILE');
    const pages = await this.parser.parse(Buffer.concat(buffers), input.contentType, signal);
    const chunks = chunkDocument(pages);
    const vectors: number[][] = [];
    let inputTokens = 0;
    for (let start = 0; start < chunks.length; start += initialEmbeddingProfile.maximumBatchSize) {
      signal.throwIfAborted();
      const batch = chunks.slice(start, start + initialEmbeddingProfile.maximumBatchSize);
      const parts = prefix.split('/');
      if (
        parts.length !== 6 ||
        parts[0] !== 'workspaces' ||
        parts[2] !== 'bots' ||
        parts[4] !== 'sources' ||
        !parts[1] ||
        !parts[3]
      )
        throw new IngestionError('INVALID_FILE');
      const response = await this.embeddings.embed({
        usage: {
          workspaceId: parts[1],
          chatbotId: parts[3],
          operationKey:
            'knowledge:' +
            createHash('sha256')
              .update(
                JSON.stringify([
                  prefix,
                  revision,
                  input.embeddingProfileKey,
                  start,
                  batch.map((c) => c.content),
                ]),
              )
              .digest('hex'),
        },
        profileKey: input.embeddingProfileKey,
        texts: batch.map((chunk) => chunk.content),
        signal,
      });
      if (
        response.vectors.length !== batch.length ||
        response.vectors.some(
          (vector) =>
            vector.length !== 1536 ||
            !vector.every((n) => Number.isFinite(n)) ||
            !vector.some((n) => n !== 0),
        )
      )
        throw new IngestionError('INVALID_EMBEDDING_RESPONSE', true);
      vectors.push(...response.vectors);
      inputTokens += response.inputTokens;
    }
    signal.throwIfAborted();
    const outputKey = `${prefix}/revisions/${revision}/indexed-${attempt}.json`;
    await this.storage.put({
      key: outputKey,
      contentType: 'application/json',
      body: Buffer.from(
        JSON.stringify({
          profile: 'knowledge-v1',
          embeddingProfileKey: input.embeddingProfileKey,
          sha256: hash.digest('hex'),
          bytes,
          pages,
          chunks: chunks.length,
          inputTokens,
          chunking: { version: 1, maximumBytes: 2000, overlapBytes: 200 },
        }),
      ),
    });
    return {
      outputKey,
      chunks: chunks.map((chunk, index) => ({ ...chunk, embedding: vectors[index] ?? [] })),
    };
  }
}
