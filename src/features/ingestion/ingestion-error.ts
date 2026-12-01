export class IngestionError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
    readonly billingOutcome: 'rejected' | 'unknown' = 'unknown',
    readonly providerRequestId?: string,
  ) {
    super(code);
  }
}
