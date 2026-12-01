import { NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ChatbotEntity } from './entities/chatbot.entity';
import type { ChatbotQueryDto } from './chatbot.dto';
import { createPage, pageOffset, resolveSort } from '../../common/pagination/page';
import { escapeLike } from '../../common/persistence/escape-like';

export class ChatbotRepository {
  constructor(
    readonly manager: EntityManager,
    readonly workspaceId: string,
  ) {}
  async list(input: ChatbotQueryDto) {
    const query = this.manager
      .getRepository(ChatbotEntity)
      .createQueryBuilder('bot')
      .where('bot.workspaceId=:workspaceId', { workspaceId: this.workspaceId });
    query.andWhere('bot.status<>:deleting', { deleting: 'deleting' });
    if (input.status) query.andWhere('bot.status=:status', { status: input.status });
    if (input.search?.trim())
      query.andWhere('bot.name ILIKE :search', {
        search: '%' + escapeLike(input.search.trim()) + '%',
      });
    const sort = resolveSort(
      input.sortBy,
      ['name', 'createdAt', 'updatedAt'] as const,
      'createdAt',
    );
    const [data, total] = await query
      .orderBy('bot.' + sort, input.sortOrder === 'asc' ? 'ASC' : 'DESC')
      .addOrderBy('bot.id', 'DESC')
      .skip(pageOffset(input))
      .take(input.limit)
      .getManyAndCount();
    return createPage(data, total, input);
  }
  async require(id: string, lock = false) {
    const query = this.manager
      .getRepository(ChatbotEntity)
      .createQueryBuilder('bot')
      .where('bot.id=:id AND bot.workspaceId=:workspaceId AND bot.status<>:deleting', {
        id,
        workspaceId: this.workspaceId,
        deleting: 'deleting',
      });
    if (lock) query.setLock('pessimistic_write');
    const bot = await query.getOne();
    if (!bot) throw new NotFoundException('Chatbot not found');
    return bot;
  }
}
