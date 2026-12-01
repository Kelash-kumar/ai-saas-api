import type { ModelDefinition } from './interfaces/ai-provider.port';

/** Explicit snapshot; no live SDK or paid provider is registered during M0. */
export const initialChatModel: Readonly<ModelDefinition> = Object.freeze({
  key: 'openai:gpt-5.4-mini-2026-03-17',
  provider: 'openai',
  providerModel: 'gpt-5.4-mini-2026-03-17',
  contextTokens: 400000,
  maximumOutputTokens: 128000,
  supportsTemperature: false,
});
export const initialEmbeddingProfile = Object.freeze({
  key: 'openai:text-embedding-3-small:1536:v1',
  provider: 'openai',
  providerModel: 'text-embedding-3-small',
  dimensions: 1536,
  maximumInputTokens: 8192,
  maximumBatchSize: 64,
});
export function resolveModel(key: string): Readonly<ModelDefinition> {
  if (key !== initialChatModel.key) throw new Error('Unsupported model key');
  return initialChatModel;
}
