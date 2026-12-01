import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { VisitorAccess } from '../public-chat/visitor-access.service';
import { type ChatActor, isVisitor, visitorKey } from '../public-chat/chat-actor';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { ChatbotRepository } from '../chatbots/chatbot.repository';
import {
  EMBEDDING_PROVIDER,
  type EmbeddingProvider,
} from '../ai-providers/interfaces/ai-provider.port';
import { initialEmbeddingProfile } from '../ai-providers/model-registry';
import { IngestionError } from '../ingestion/ingestion-error';
import { RetrievalRepository } from './retrieval.repository';
import { queryTerms } from './retrieval-query';
import { buildContext, rankPassages } from './retrieval-context';
import { retrievalLimits } from './retrieval.types';
import type { SearchKnowledgeDto } from './retrieval.dto';
import { randomUUID } from 'node:crypto';
import { UsageError } from '../usage/usage-error';
import type { Passage } from './retrieval.types';

@Injectable()
export class RetrievalService {
  constructor(
    private readonly access: WorkspaceAccess,
    private readonly visitors: VisitorAccess,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
  ) {}
  private scoped<T>(
    actor: ChatActor,
    workspaceId: string,
    botId: string,
    work: (repository: RetrievalRepository) => Promise<T>,
  ) {
    if (isVisitor(actor))
      return this.visitors.scoped(actor, workspaceId, botId, (m) =>
        work(new RetrievalRepository(m, workspaceId, botId)),
      );
    return this.access.scoped(actor, workspaceId, false, async (repository) => {
      await new ChatbotRepository(repository.manager, workspaceId).require(botId);
      return work(new RetrievalRepository(repository.manager, workspaceId, botId));
    });
  }
  async retrieve(
    actor: ChatActor,
    workspaceId: string,
    botId: string,
    input: SearchKnowledgeDto,
    signal?: AbortSignal,
  ) {
    const query = input.query.normalize('NFC').trim();
    const terms = queryTerms(query);
    if (!query || query.length > 500 || Buffer.byteLength(query, 'utf8') > 2000 || !terms.length)
      throw new BadRequestException(
        'Enter a specific question or a few search terms (up to 500 characters).',
      );
    const count = await this.scoped(actor, workspaceId, botId, (repository) =>
      repository.sourceCount(),
    );
    let vector: number[] | null = null;
    let warning: string | null = null;
    if (input.mode === 'hybrid' && count) {
      try {
        const response = await this.embeddings.embed({
          usage: {
            workspaceId,
            chatbotId: botId,
            visitorKey: visitorKey(actor),
            operationKey: 'search:' + (input.requestId ?? randomUUID()),
          },
          profileKey: initialEmbeddingProfile.key,
          texts: [query],
          signal: AbortSignal.any([AbortSignal.timeout(12000), ...(signal ? [signal] : [])]),
        });
        vector = response.vectors[0] ?? null;
        if (
          !vector ||
          vector.length !== 1536 ||
          !vector.every((n) => Number.isFinite(n) && Math.abs(n) <= 3.402823466e38) ||
          !vector.some((n) => n !== 0)
        )
          throw new IngestionError('INVALID_EMBEDDING_RESPONSE');
      } catch (error) {
        vector = null;
        warning =
          error instanceof UsageError
            ? error.code
            : error instanceof IngestionError && error.code === 'EMBEDDING_NOT_CONFIGURED'
              ? 'SEMANTIC_NOT_CONFIGURED'
              : 'SEMANTIC_UNAVAILABLE';
      }
    }
    // Re-check access after the provider call; no database transaction waits on the network.
    return this.scoped(actor, workspaceId, botId, async (repository) => {
      const keyword = await repository.keyword(terms);
      const semantic = vector
        ? await repository.vector(vector)
        : { candidates: [], available: false };
      if (vector && !semantic.available) warning = 'SEMANTIC_UNAVAILABLE';
      const ranked = rankPassages(keyword, semantic.candidates);
      const current = await repository.hydrate(ranked);
      const built = buildContext(ranked, current);
      const indexedSources = await repository.sourceCount();
      return {
        ...built,
        version: retrievalLimits.version,
        query,
        requestedMode: input.mode,
        mode: vector && semantic.available ? ('hybrid' as const) : ('keyword' as const),
        warning,
        indexedSources,
        emptyReason: built.passages.length
          ? null
          : indexedSources
            ? ('no_matches' as const)
            : ('no_indexed_sources' as const),
      };
    });
  }
  async assertCurrent(
    actor: ChatActor,
    workspaceId: string,
    botId: string,
    passages: Passage[],
  ): Promise<void> {
    if (!passages.length) return;
    await this.scoped(actor, workspaceId, botId, async (repository) => {
      const current = await repository.hydrate(passages);
      const keys = new Set(current.map((p) => `${p.sourceId}:${p.revision}:${p.ordinal}`));
      if (passages.some((p) => !keys.has(`${p.sourceId}:${p.revision}:${p.ordinal}`)))
        throw new ConflictException(
          'Knowledge changed while preparing this answer. Ask again for the current information.',
        );
    });
  }
  async preview(actor: ChatActor, workspaceId: string, botId: string, input: SearchKnowledgeDto) {
    const { context, ...result } = await this.retrieve(actor, workspaceId, botId, input);
    void context;
    return result;
  }
  citation(actor: ChatActor, workspaceId: string, botId: string, citationId: string) {
    const match =
      /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([1-9][0-9]{0,8})\.([0-9]{1,8})$/i.exec(
        citationId,
      );
    if (!match) throw new NotFoundException('Source passage not found.');
    return this.scoped(actor, workspaceId, botId, async (repository) => {
      const rows = await repository.hydrate([
        {
          sourceId: match[1] ?? '',
          revision: Number(match[2]),
          ordinal: Number(match[3]),
          page: 1,
          label: '',
          kind: 'text',
          content: '',
        },
      ]);
      if (!rows[0])
        throw new NotFoundException(
          'This passage is no longer available. Search again for the current knowledge.',
        );
      return { ...rows[0], citationId };
    });
  }
}
