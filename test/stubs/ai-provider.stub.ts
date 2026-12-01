import { createHash } from 'node:crypto';
import type {
  AiProvider,
  EmbeddingProvider,
  EmbeddingRequest,
  GenerationRequest,
  ProviderEvent,
} from '../../src/features/ai-providers/interfaces/ai-provider.port';
import {
  initialEmbeddingProfile,
  resolveModel,
} from '../../src/features/ai-providers/model-registry';

/** Test-only transport fake. It does not measure retrieval or language quality. */
export class StubAiProvider implements AiProvider {
  async *generate(request: GenerationRequest): AsyncIterable<ProviderEvent> {
    resolveModel(request.modelKey);
    request.signal.throwIfAborted();
    await Promise.resolve();
    yield { type: 'delta', text: '[stub] ' + (request.context[0]?.content ?? 'No evidence.') };
    request.signal.throwIfAborted();
    yield { type: 'usage', inputTokens: 1, outputTokens: 1 };
    yield { type: 'done', reason: 'stop' };
  }
}

export class StubEmbeddingProvider implements EmbeddingProvider {
  async embed(request: EmbeddingRequest): Promise<{ vectors: number[][]; inputTokens: number }> {
    request.signal.throwIfAborted();
    if (
      request.profileKey !== initialEmbeddingProfile.key ||
      request.texts.length < 1 ||
      request.texts.length > initialEmbeddingProfile.maximumBatchSize
    )
      throw new Error('Unsupported stub embedding request');
    await Promise.resolve();
    const vectors = request.texts.map((text) => {
      const hash = createHash('sha256').update(text).digest();
      const values = Array.from(
        { length: initialEmbeddingProfile.dimensions },
        (_, i) => ((hash[i % hash.length] ?? 0) - 127.5) / 127.5,
      );
      const norm = Math.hypot(...values);
      return values.map((value) => value / norm);
    });
    request.signal.throwIfAborted();
    return { vectors, inputTokens: request.texts.length };
  }
}
