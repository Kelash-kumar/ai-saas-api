import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { LocalObjectStorage } from '../../core/storage/local-object-storage';
import { UsageAccounting, type UsageOperation } from '../usage/usage-accounting.service';
import { UsageError } from '../usage/usage-error';
import { IngestionError } from '../ingestion/ingestion-error';
import { OpenAiEmbeddingProvider } from './embedding-provider.service';
import { ProviderRegistry } from './provider-registry.service';
import { initialEmbeddingProfile } from './model-registry';
import type { EmbeddingProvider, EmbeddingRequest } from './interfaces/ai-provider.port';

interface Receipt {
  providerRequestId?: string;
  fingerprint: string;
  vectors: number[][];
  inputTokens: number;
}
@Injectable()
export class MeteredEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly raw: OpenAiEmbeddingProvider,
    private readonly providers: ProviderRegistry,
    private readonly accounting: UsageAccounting,
    private readonly storage: LocalObjectStorage,
  ) {}
  private key(op: UsageOperation) {
    return `workspaces/${op.workspace_id}/usage/${op.id}.json`;
  }
  async replay(op: UsageOperation): Promise<Receipt | null> {
    const key = this.key(op);
    const meta = await this.storage.head(key);
    if (!meta) return null;
    if (meta.bytes > 4_194_304 || meta.contentType !== 'application/json')
      throw new Error('Invalid usage receipt');
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const part of this.storage.read(key, AbortSignal.timeout(10000))) {
      bytes += part.byteLength;
      if (bytes > 4_194_304) throw new Error('Usage receipt exceeds limit');
      chunks.push(Buffer.from(part));
    }
    const r = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Receipt;
    if (
      r.fingerprint !== op.fingerprint ||
      !Number.isSafeInteger(r.inputTokens) ||
      r.inputTokens <= 0 ||
      !Array.isArray(r.vectors) ||
      !r.vectors.length ||
      r.vectors.length > 64 ||
      r.vectors.some(
        (v) =>
          !Array.isArray(v) ||
          v.length !== 1536 ||
          !v.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
          !v.some((n) => n !== 0),
      )
    )
      throw new Error('Invalid usage receipt');
    await this.accounting.finish(op, {
      inputTokens: r.inputTokens,
      outputTokens: 0,
      resultKey: key,
      providerRequestId: r.providerRequestId,
    });
    return r;
  }
  async recover(workspaceId: string) {
    const pending = await this.accounting.pending(workspaceId);
    let recovered = 0;
    for (const op of pending)
      if (['knowledge_embedding', 'search_embedding'].includes(op.kind) && (await this.replay(op)))
        recovered++;
    return { recovered, pending: pending.length - recovered };
  }
  async embed(request: EmbeddingRequest): Promise<{ vectors: number[][]; inputTokens: number }> {
    const context = request.usage;
    if (!context) throw new Error('Metered embedding requires authorized usage context');
    if (
      request.profileKey !== initialEmbeddingProfile.key ||
      !request.texts.length ||
      request.texts.length > 64 ||
      request.texts.some((t) => !t.trim() || Buffer.byteLength(t, 'utf8') > 2000)
    )
      throw new IngestionError('INVALID_EMBEDDING_INPUT');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ profile: request.profileKey, texts: request.texts }))
      .digest('hex');
    // Replays must work even if an administrator subsequently removes the provider key.
    const admission = await this.accounting.admit({
      ...context,
      fingerprint,
      kind: context.operationKey.startsWith('knowledge:')
        ? 'knowledge_embedding'
        : 'search_embedding',
      modelKey: request.profileKey,
      price: { version: 'embedding-credit-v1', input: 1000, output: 0 },
      inputTokens: request.texts.reduce((n, t) => n + Buffer.byteLength(t, 'utf8') + 16, 0),
      outputTokens: 0,
    });
    const op = admission.operation;
    if (!admission.fresh) {
      const cached = await this.replay(op);
      if (cached) return { vectors: cached.vectors, inputTokens: cached.inputTokens };
      throw new UsageError(
        op.state === 'uncertain'
          ? 'USAGE_UNCERTAIN'
          : op.state === 'settled'
            ? 'USAGE_RESULT_UNAVAILABLE'
            : 'USAGE_IN_PROGRESS',
        op.state === 'uncertain'
          ? 'The previous AI request has an uncertain outcome. Its credits remain held for review.'
          : 'This AI request is already running or its saved result is unavailable.',
        409,
      );
    }
    let dispatched = false;
    try {
      request.signal.throwIfAborted();
      if (!(await this.providers.configured('openai')))
        throw new IngestionError('EMBEDDING_NOT_CONFIGURED', false, 'rejected');
      await this.accounting.dispatch(op);
      dispatched = true;
      const result = await this.raw.embed(request);
      // Durable receipt precedes settlement, so a lost database acknowledgement can be recovered.
      await this.storage.put({
        key: this.key(op),
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify({ fingerprint, ...result })),
      });
      await this.accounting.finish(op, {
        inputTokens: result.inputTokens,
        outputTokens: 0,
        resultKey: this.key(op),
        providerRequestId: result.providerRequestId,
      });
      return result;
    } catch (error) {
      const unused =
        !dispatched || (error instanceof IngestionError && error.billingOutcome === 'rejected');
      await this.accounting
        .finish(op, {
          unused,
          providerRequestId: error instanceof IngestionError ? error.providerRequestId : undefined,
        })
        .catch(() => undefined);
      if (dispatched && !unused)
        throw new UsageError(
          'USAGE_UNCERTAIN',
          'The provider outcome is uncertain. Credits remain held. Check Usage & limits to recover a saved receipt or request administrator review.',
          409,
        );
      throw error;
    }
  }
}
