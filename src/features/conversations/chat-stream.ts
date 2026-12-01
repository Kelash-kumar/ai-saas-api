import type { Response } from 'express';
import { encodeChatEvent, type ChatEvent } from '../../contracts/chat-v1';
export async function writeChatStream(
  response: Response,
  prepare: (signal: AbortSignal) => Promise<AsyncIterable<ChatEvent>>,
): Promise<void> {
  const controller = new AbortController();
  const close = () => {
    if (!response.writableEnded) controller.abort();
  };
  response.once('close', close);
  let keepalive: ReturnType<typeof setInterval> | undefined;
  try {
    const events = await prepare(controller.signal);
    response.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    keepalive = setInterval(() => {
      if (!response.destroyed && !response.writableEnded) response.write(': keepalive\n\n');
    }, 15000);
    for await (const event of events) {
      if (response.destroyed) {
        controller.abort();
        break;
      }
      if (!response.write(encodeChatEvent(event)))
        await new Promise<void>((resolve) => {
          const ready = () => {
            response.off('close', ready);
            response.off('drain', ready);
            resolve();
          };
          response.once('close', ready);
          response.once('drain', ready);
        });
    }
  } catch (error) {
    if (!response.headersSent) throw error;
    controller.abort();
    if (!response.destroyed && !response.writableEnded)
      response.write(
        encodeChatEvent({
          type: 'error',
          data: {
            code: 'CHAT_STREAM_INTERRUPTED',
            message:
              'The response stream was interrupted. Refresh the transcript before starting a new request.',
            retryable: false,
          },
        }),
      );
  } finally {
    if (keepalive) clearInterval(keepalive);
    response.off('close', close);
    if (response.headersSent && !response.writableEnded) response.end();
  }
}
