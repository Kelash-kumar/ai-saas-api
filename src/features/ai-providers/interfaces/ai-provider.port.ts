import type { AiProviderId } from '../../../contracts/ai-providers';
import type { UsageContext } from '../../usage/usage-accounting.service';
export const AI_PROVIDER = Symbol('AI_PROVIDER');
export const EMBEDDING_PROVIDER = Symbol('EMBEDDING_PROVIDER');

export interface ModelDefinition {
  key: string;
  provider: AiProviderId;
  providerModel: string;
  contextTokens: number;
  maximumOutputTokens: number;
  supportsTemperature: boolean;
  maximumTemperature?: number;
}
export interface GenerationRequest {
  model?: ModelDefinition;
  temperature?: number | null;
  modelKey: string;
  instructions: string;
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
  context: ReadonlyArray<{ sourceId: string; content: string }>;
  maximumOutputTokens: number;
  signal: AbortSignal;
}
export type ProviderEvent =
  | { type: 'delta'; text: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number; providerRequestId?: string }
  | { type: 'done'; reason: 'stop' | 'length' };
/** Receives only authorized context. Provider events never become public events directly. */
export interface AiProvider {
  generate(request: GenerationRequest): AsyncIterable<ProviderEvent>;
}
export interface EmbeddingRequest {
  usage?: UsageContext;
  profileKey: string;
  texts: readonly string[];
  signal: AbortSignal;
}
export interface EmbeddingProvider {
  embed(request: EmbeddingRequest): Promise<{ vectors: number[][]; inputTokens: number }>;
}
