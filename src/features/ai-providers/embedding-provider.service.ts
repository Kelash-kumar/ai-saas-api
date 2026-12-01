import { Injectable } from '@nestjs/common';
import { ProviderRegistry } from './provider-registry.service';
import type { EmbeddingProvider, EmbeddingRequest } from './interfaces/ai-provider.port';
import { initialEmbeddingProfile } from './model-registry';
import { IngestionError } from '../ingestion/ingestion-error';

@Injectable()
export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  constructor(private readonly providers: ProviderRegistry) {}
  async embed(
    request: EmbeddingRequest,
  ): Promise<{ vectors: number[][]; inputTokens: number; providerRequestId?: string }> {
    let connection: Awaited<ReturnType<ProviderRegistry['connection']>>;
    try {
      connection = await this.providers.connection('openai');
    } catch {
      throw new IngestionError('EMBEDDING_NOT_CONFIGURED', false, 'rejected');
    }
    if (
      request.profileKey !== initialEmbeddingProfile.key ||
      !request.texts.length ||
      request.texts.length > 64 ||
      request.texts.some((text) => !text.trim() || Buffer.byteLength(text, 'utf8') > 2000)
    )
      throw new IngestionError('INVALID_EMBEDDING_INPUT');
    let response: Response;
    try {
      response = await fetch(connection.baseUrl + '/embeddings', {
        method: 'POST',
        headers: { ...connection.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: initialEmbeddingProfile.providerModel,
          dimensions: initialEmbeddingProfile.dimensions,
          encoding_format: 'float',
          input: request.texts,
        }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
        redirect: 'error',
      });
    } catch {
      throw new IngestionError('EMBEDDING_UNAVAILABLE', true);
    }
    const headerId = response.headers.get('x-request-id');
    const providerRequestId =
      headerId && /^[A-Za-z0-9_.:-]{1,160}$/.test(headerId) ? headerId : undefined;
    if (!response.ok) {
      await response.body?.cancel();
      throw new IngestionError(
        response.status === 401 || response.status === 403
          ? 'EMBEDDING_AUTH_FAILED'
          : response.status === 429
            ? 'EMBEDDING_RATE_LIMITED'
            : 'EMBEDDING_UNAVAILABLE',
        response.status === 429 || response.status >= 500,
        response.status >= 400 && response.status < 500 ? 'rejected' : 'unknown',
        providerRequestId,
      );
    }
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new IngestionError('INVALID_EMBEDDING_RESPONSE', true);
    }
    if (
      !value ||
      typeof value !== 'object' ||
      !('data' in value) ||
      !Array.isArray(value.data) ||
      value.data.length !== request.texts.length
    )
      throw new IngestionError('INVALID_EMBEDDING_RESPONSE', true);
    const vectors: number[][] = Array.from({ length: request.texts.length });
    for (const item of value.data as unknown[]) {
      if (
        !item ||
        typeof item !== 'object' ||
        !('index' in item) ||
        !Number.isInteger(item.index) ||
        typeof item.index !== 'number' ||
        item.index < 0 ||
        item.index >= vectors.length ||
        vectors[item.index] ||
        !('embedding' in item) ||
        !Array.isArray(item.embedding) ||
        item.embedding.length !== 1536 ||
        !item.embedding.every((n: unknown) => typeof n === 'number' && Number.isFinite(n))
      )
        throw new IngestionError('INVALID_EMBEDDING_RESPONSE', true);
      vectors[item.index] = item.embedding as number[];
    }
    if (vectors.some((vector) => !vector || !vector.some((n) => n !== 0)))
      throw new IngestionError('INVALID_EMBEDDING_RESPONSE', true);
    let inputTokens = -1;
    if (
      'usage' in value &&
      value.usage &&
      typeof value.usage === 'object' &&
      'prompt_tokens' in value.usage &&
      typeof value.usage.prompt_tokens === 'number' &&
      Number.isSafeInteger(value.usage.prompt_tokens) &&
      value.usage.prompt_tokens > 0
    )
      inputTokens = value.usage.prompt_tokens;
    if (inputTokens < 0) throw new IngestionError('INVALID_EMBEDDING_RESPONSE', true);
    return { vectors, inputTokens, providerRequestId };
  }
}
