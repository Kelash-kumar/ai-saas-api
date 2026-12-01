/** Canonical browser-safe protocol. Sync dashboard copies with contracts:sync. */
export const CHAT_PROTOCOL_VERSION = '1' as const;
export const MAX_CHAT_EVENT_BYTES = 65536;

export const saasErrorStatus = {
  INVALID_CONFIGURATION: 400,
  INVALID_MESSAGE: 400,
  WORKSPACE_ACCESS_DENIED: 403,
  BOT_UNAVAILABLE: 404,
  SOURCE_NOT_READY: 409,
  GENERATION_IN_PROGRESS: 409,
  FILE_UNSUPPORTED: 415,
  SOURCE_LIMIT_EXCEEDED: 413,
  USAGE_LIMIT_EXCEEDED: 429,
  RATE_LIMITED: 429,
  PROVIDER_UNAVAILABLE: 503,
  CHAT_STREAM_INTERRUPTED: 502,
} as const;
export type SaasErrorCode = keyof typeof saasErrorStatus;

export interface Citation {
  citationId?: string;
  reference?: string;
  sourceId: string;
  label: string;
  url?: string;
  page?: number;
}
export type ChatEvent =
  | { type: 'started'; data: { requestId: string; conversationId: string } }
  | { type: 'delta'; data: { text: string } }
  | { type: 'sources'; data: { citations: Citation[] } }
  | { type: 'usage'; data: { inputTokens: number; outputTokens: number } }
  | { type: 'done'; data: { reason: 'stop' | 'length' | 'cancelled' } }
  | {
      type: 'error';
      data: { code: SaasErrorCode; message: string; retryable: boolean };
    };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function keys(value: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function text(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum;
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function citation(value: unknown): value is Citation {
  if (
    !object(value) ||
    !keys(value, ['sourceId', 'label', 'url', 'page', 'citationId', 'reference'])
  )
    return false;
  if (
    value.citationId !== undefined &&
    (typeof value.citationId !== 'string' ||
      !/^[0-9a-f-]{36}\.[1-9][0-9]{0,8}\.[0-9]{1,8}$/i.test(value.citationId))
  )
    return false;
  if (
    value.reference !== undefined &&
    (typeof value.reference !== 'string' || !/^S[1-9][0-9]?$/.test(value.reference))
  )
    return false;
  if (typeof value.sourceId !== 'string' || !uuid.test(value.sourceId)) return false;
  if (!text(value.label, 300)) return false;
  if (value.page !== undefined && (!count(value.page) || value.page < 1)) return false;
  if (value.url !== undefined) {
    if (!text(value.url, 2048)) return false;
    try {
      const url = new URL(value.url);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Reject malformed/provider-specific payloads without echoing their content. */
export function parseChatEvent(type: string, payload: unknown): ChatEvent {
  if (object(payload)) {
    let valid = false;
    switch (type) {
      case 'started':
        valid =
          keys(payload, ['requestId', 'conversationId']) &&
          typeof payload.requestId === 'string' &&
          uuid.test(payload.requestId) &&
          typeof payload.conversationId === 'string' &&
          uuid.test(payload.conversationId);
        break;
      case 'delta':
        valid = keys(payload, ['text']) && text(payload.text, 16384);
        break;
      case 'sources':
        valid =
          keys(payload, ['citations']) &&
          Array.isArray(payload.citations) &&
          payload.citations.length <= 20 &&
          payload.citations.every(citation);
        break;
      case 'usage':
        valid =
          keys(payload, ['inputTokens', 'outputTokens']) &&
          count(payload.inputTokens) &&
          count(payload.outputTokens);
        break;
      case 'done':
        valid =
          keys(payload, ['reason']) &&
          typeof payload.reason === 'string' &&
          ['stop', 'length', 'cancelled'].includes(payload.reason);
        break;
      case 'error':
        valid =
          keys(payload, ['code', 'message', 'retryable']) &&
          typeof payload.code === 'string' &&
          Object.hasOwn(saasErrorStatus, payload.code) &&
          text(payload.message, 500) &&
          typeof payload.retryable === 'boolean';
        break;
    }
    if (valid) return { type, data: payload } as ChatEvent;
  }
  throw new Error('Invalid chat protocol event');
}

export function encodeChatEvent(event: ChatEvent): string {
  parseChatEvent(event.type, event.data);
  const frame = `event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
  if (new TextEncoder().encode(frame).length > MAX_CHAT_EVENT_BYTES) {
    throw new Error('Chat protocol event exceeds size limit');
  }
  return frame;
}
