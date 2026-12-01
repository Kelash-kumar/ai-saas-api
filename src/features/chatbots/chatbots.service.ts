import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { ModelCatalogReader } from '../ai-providers/model-catalog-reader';
import { ChatbotAvatarEntity } from './entities/chatbot-avatar.entity';
import type { ChatbotQueryDto, CreateChatbotDto, UpdateChatbotDto } from './chatbot.dto';
import { ChatbotRepository } from './chatbot.repository';
import { ChatbotEntity } from './entities/chatbot.entity';
import { validateChatbotSettings } from './contracts/chatbot-settings';

@Injectable()
export class ChatbotsService {
  constructor(
    private readonly access: WorkspaceAccess,
    private readonly catalog: ModelCatalogReader,
  ) {}
  list(actor: Principal, workspaceId: string, query: ChatbotQueryDto) {
    return this.access.scoped(actor, workspaceId, false, (repository) =>
      new ChatbotRepository(repository.manager, workspaceId).list(query),
    );
  }
  models(actor: Principal, workspaceId: string) {
    return this.access.scoped(actor, workspaceId, false, (repository) =>
      this.catalog.available(repository.manager),
    );
  }
  get(actor: Principal, workspaceId: string, id: string) {
    return this.access.scoped(actor, workspaceId, false, (repository) =>
      new ChatbotRepository(repository.manager, workspaceId).require(id),
    );
  }
  create(actor: Principal, workspaceId: string, input: CreateChatbotDto) {
    return this.access.scoped(actor, workspaceId, false, async (repository, _workspace, role) => {
      if (role === 'viewer') throw new ForbiddenException('Viewers cannot create chatbots.');
      const model = await this.catalog.require(repository.manager, input.modelKey);
      const modelKey = model.key;
      const settings = validateChatbotSettings(input.settings ?? {}, model);
      if (settings.identity.avatarId)
        throw new BadRequestException('Upload a logo after creating your chatbot.');
      await repository.manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'chatbots:' + workspaceId,
      ]);
      if ((await repository.manager.getRepository(ChatbotEntity).countBy({ workspaceId })) >= 100)
        throw new BadRequestException('This workspace has reached its chatbot limit.');
      return repository.manager
        .getRepository(ChatbotEntity)
        .save({ workspaceId, name: input.name, modelKey, settings, status: 'draft' });
    });
  }
  update(actor: Principal, workspaceId: string, id: string, input: UpdateChatbotDto) {
    return this.access.scoped(actor, workspaceId, false, async (repository, _workspace, role) => {
      if (role === 'viewer')
        throw new ForbiddenException('Viewers cannot change chatbot settings.');
      const bots = new ChatbotRepository(repository.manager, workspaceId);
      const bot = await bots.require(id, true);
      if (bot.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime())
        throw new ConflictException(
          'This chatbot was updated elsewhere. Reload to see the latest settings.',
        );
      const modelKey = input.modelKey ?? bot.modelKey;
      const model = await this.catalog.require(
        repository.manager,
        modelKey,
        modelKey === bot.modelKey,
      );
      const settings = validateChatbotSettings(input.settings ?? bot.settings, model);
      if (
        settings.identity.avatarId &&
        !(await repository.manager
          .getRepository(ChatbotAvatarEntity)
          .existsBy({ id: settings.identity.avatarId, chatbotId: id }))
      )
        throw new BadRequestException('Choose a logo uploaded for this chatbot.');
      if (bot.status === 'live' && input.status === 'draft')
        throw new BadRequestException('Pause the published chatbot instead.');
      const result = await repository.manager
        .getRepository(ChatbotEntity)
        .createQueryBuilder()
        .update()
        .set({
          name: input.name ?? bot.name,
          modelKey,
          settings,
          status: input.status ?? bot.status,
          updatedAt: () => "GREATEST(clock_timestamp(), updated_at + interval '1 millisecond')",
        })
        .where('id=:id AND workspace_id=:workspaceId', { id, workspaceId })
        .execute();
      if (result.affected !== 1)
        throw new ConflictException('Access or settings changed. Reload this chatbot.');
      return bots.require(id);
    });
  }
  remove(actor: Principal, workspaceId: string, id: string) {
    return this.access.scoped(actor, workspaceId, true, async (repository) => {
      const bot = await new ChatbotRepository(repository.manager, workspaceId).require(id, true);
      const sources = await repository.manager.query<Array<{ id: string }>>(
        'SELECT id FROM knowledge_sources WHERE chatbot_id=$1 LIMIT 1',
        [id],
      );
      if (sources.length)
        throw new ConflictException('Remove knowledge sources before deleting this chatbot.');
      await repository.manager.getRepository(ChatbotEntity).delete({ id: bot.id, workspaceId });
      return { message: 'Chatbot deleted.' };
    });
  }
}
