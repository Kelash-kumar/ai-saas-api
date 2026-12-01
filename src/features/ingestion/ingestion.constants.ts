import type { WebsiteConfig } from '../../contracts/website';
export const ingestionLimits = Object.freeze({
  pdfBytes: 10 * 1024 * 1024,
  textBytes: 2 * 1024 * 1024,
  uploadTtlSeconds: 900,
  uploadTimeoutMs: 30000,
  leaseSeconds: 60,
  attemptsPerRun: 3,
  pollMs: 1500,
  sourcesPerBot: 100,
});
export type JobStatus =
  | 'awaiting_upload'
  | 'uploading'
  | 'queued'
  | 'running'
  | 'retry'
  | 'completed'
  | 'failed'
  | 'cancelled';
export interface IngestionInput {
  objectKey: string;
  contentType: 'application/pdf' | 'text/plain';
  expectedBytes: number;
  expiresAt: string;
  profile: 'upload-validation-v1' | 'knowledge-v1' | 'website-discovery-v1' | 'website-v1';
  website?: WebsiteConfig;
  embeddingProfileKey?: string;
}
export const retryableErrors = [
  'USAGE_BUDGET_EXCEEDED',
  'USAGE_RATE_LIMIT',
  'USAGE_CONCURRENCY_LIMIT',
  'USAGE_IN_PROGRESS',
  'USAGE_UNCERTAIN',
  'STORAGE_UNAVAILABLE',
  'LEASE_EXPIRED',
  'WORKER_INTERRUPTED',
  'EMBEDDING_NOT_CONFIGURED',
  'EMBEDDING_AUTH_FAILED',
  'EMBEDDING_UNAVAILABLE',
  'EMBEDDING_RATE_LIMITED',
  'INVALID_EMBEDDING_RESPONSE',
];
