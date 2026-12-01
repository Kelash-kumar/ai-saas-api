import { BadRequestException } from '@nestjs/common';
import { encodeChatEvent, parseChatEvent } from '../../src/contracts/chat-v1';
import { validateChatbotSettings } from '../../src/features/chatbots/contracts/chatbot-settings';
import { validateSourceConfig } from '../../src/features/knowledge/contracts/source-config';
import { validateMessageInput } from '../../src/features/chat/contracts/message-input';
import {
  initialChatModel,
  initialEmbeddingProfile,
} from '../../src/features/ai-providers/model-registry';
import { StubAiProvider, StubEmbeddingProvider } from '../stubs/ai-provider.stub';
import { MemoryObjectStorage, StubTextParser, StubWebsiteCrawler } from '../stubs/ingestion.stub';

describe('M0 configuration contracts', () => {
  it('requires an idempotency UUID and rejects empty or oversized messages', () => {
    const requestId = '11111111-1111-4111-8111-111111111111';
    expect(validateMessageInput({ requestId, content: 'Hello' })).toEqual({
      requestId,
      content: 'Hello',
    });
    for (const content of ['', ' ', 'x'.repeat(8001)]) {
      expect(() => validateMessageInput({ requestId, content })).toThrow(BadRequestException);
    }
    expect(() => validateMessageInput({ requestId: 'invalid', content: 'Hello' })).toThrow(
      BadRequestException,
    );
  });
  it('supplies safe UI defaults without allowing arbitrary models or unsupported parameters', () => {
    const settings = validateChatbotSettings({});
    expect(settings.language).toBe('auto');
    expect(settings.appearance).toEqual({ theme: 'system', accent: '#0f766e' });
    expect(settings.maximumOutputTokens).toBeLessThanOrEqual(initialChatModel.maximumOutputTokens);
    expect(() => validateChatbotSettings({}, 'arbitrary-provider')).toThrow(BadRequestException);
    expect(() => validateChatbotSettings({ temperature: 1 })).toThrow(BadRequestException);
    expect(() => validateChatbotSettings({ appearance: { accent: 'url(unsafe)' } })).toThrow(
      BadRequestException,
    );
    expect(() => validateChatbotSettings({ maximumOutputTokens: '1024' })).toThrow(
      BadRequestException,
    );
  });
  it('bounds website imports and rejects credentials, fragments and unknown settings', () => {
    expect(validateSourceConfig('website', { url: 'https://example.test/docs' })).toMatchObject({
      maximumPages: 20,
    });
    for (const config of [
      { url: 'file:///etc/passwd' },
      { url: 'https://user:secret@example.test' },
      { url: 'https://example.test/#secret' },
      { url: 'https://example.test', maximumPages: 101 },
      { url: 'https://example.test', ignoreRobots: true },
    ])
      expect(() => validateSourceConfig('website', config)).toThrow(BadRequestException);
  });
  it('rejects storage traversal and does not expose rejected secrets in errors', () => {
    expect(() => validateSourceConfig('pdf', { objectKey: '../secret.pdf' })).toThrow(
      BadRequestException,
    );
    try {
      validateChatbotSettings({ apiKey: 'private-value' });
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify((error as BadRequestException).getResponse())).not.toContain(
        'private-value',
      );
    }
  });
});

describe('M0 wire protocol', () => {
  it('encodes JSON newlines without injecting SSE fields', () => {
    const event = parseChatEvent('delta', { text: 'hello\nevent: error' });
    expect(encodeChatEvent(event).split('\n')).toHaveLength(4);
  });
  it.each([
    ['delta', { text: 'x', apiKey: 'secret' }],
    ['usage', { inputTokens: -1, outputTokens: 2 }],
    ['sources', { citations: [{ sourceId: 'invalid', label: 'Source' }] }],
    ['done', { reason: 'unknown' }],
    ['error', { code: 'INTERNAL_PROVIDER_DETAIL', message: 'bad', retryable: true }],
  ])('rejects invalid %s payload', (type, payload) => {
    expect(() => parseChatEvent(type, payload)).toThrow('Invalid chat protocol event');
  });
});

describe('M0 deterministic adapters', () => {
  it('generates a deterministic transport response without provider credentials', async () => {
    const events = [];
    for await (const event of new StubAiProvider().generate({
      modelKey: initialChatModel.key,
      instructions: 'Test',
      messages: [],
      context: [{ sourceId: 'fixture', content: 'Known fact.' }],
      maximumOutputTokens: 100,
      signal: new AbortController().signal,
    }))
      events.push(event);
    expect(events[0]).toEqual({ type: 'delta', text: '[stub] Known fact.' });
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'stop' });
  });
  it('creates stable vectors with the selected dimension and honours aborts', async () => {
    const provider = new StubEmbeddingProvider();
    const request = {
      profileKey: initialEmbeddingProfile.key,
      texts: ['alpha', 'alpha'],
      signal: new AbortController().signal,
    };
    const result = await provider.embed(request);
    expect(result.vectors[0]).toHaveLength(1536);
    expect(result.vectors[0]).toEqual(result.vectors[1]);
    const aborted = new AbortController();
    aborted.abort();
    await expect(provider.embed({ ...request, signal: aborted.signal })).rejects.toThrow();
  });
  it('keeps original bytes private and parses only the declared fixture format', async () => {
    const storage = new MemoryObjectStorage();
    const body = Buffer.from('Synthetic knowledge.');
    await storage.put({ key: 'fixture', contentType: 'text/plain', body });
    body.fill(0);
    const parser = new StubTextParser();
    const result = await parser.parse({
      body: storage.read('fixture', new AbortController().signal),
      contentType: 'text/plain',
      maximumPages: 1,
      signal: new AbortController().signal,
    });
    expect(result.pages[0]?.text).toBe('Synthetic knowledge.');
    await storage.remove(['fixture', 'fixture']);
    expect(await storage.head('fixture')).toBeNull();
  });
  it('bounds fixture crawls without contacting websites', async () => {
    const crawler = new StubWebsiteCrawler([
      { url: 'https://example.test/a', content: 'A' },
      { url: 'https://example.test/b', content: 'B' },
    ]);
    const pages = [];
    for await (const page of crawler.crawl({
      url: 'https://example.test',
      includePaths: [],
      excludePaths: [],
      maximumPages: 1,
      maximumBytes: 10,
      signal: new AbortController().signal,
    }))
      pages.push(page);
    expect(pages).toHaveLength(1);
  });
});
