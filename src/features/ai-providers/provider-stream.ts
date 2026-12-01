/** Provider framing is bounded and never forwarded directly to clients. */
export async function* providerFrames(
  response: Response,
  signal: AbortSignal,
): AsyncGenerator<{ event: string; data: string }> {
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    await response.body?.cancel();
    throw new GenerationError('unknown');
  }
  const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>,
    decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '',
    bytes = 0;
  const abort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const part = await reader.read();
      signal.throwIfAborted();
      bytes += part.value?.byteLength ?? 0;
      if (bytes > 8_388_608) throw new GenerationError('unknown');
      buffer += decoder.decode(part.value, { stream: !part.done });
      let split: RegExpExecArray | null;
      while ((split = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, split.index);
        buffer = buffer.slice(split.index + split[0].length);
        if (Buffer.byteLength(frame) > 262144) throw new GenerationError('unknown');
        let event = '';
        const data: string[] = [];
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (data.length) yield { event, data: data.join('\n') };
      }
      if (Buffer.byteLength(buffer) > 262144) throw new GenerationError('unknown');
      if (part.done) {
        if (buffer.trim()) throw new GenerationError('unknown');
        return;
      }
    }
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
export class GenerationError extends Error {
  constructor(
    readonly billingOutcome: 'rejected' | 'unknown',
    readonly providerRequestId?: string,
  ) {
    super('AI provider could not complete this request.');
  }
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new GenerationError('unknown');
  return value as Record<string, unknown>;
}
export function tokens(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new GenerationError('unknown');
  return value;
}
