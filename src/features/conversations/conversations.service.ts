import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { VisitorAccess } from '../public-chat/visitor-access.service';
import { type ChatActor, isVisitor } from '../public-chat/chat-actor';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { ChatbotRepository } from '../chatbots/chatbot.repository';
import { ModelCatalogReader } from '../ai-providers/model-catalog-reader';
import type {
  ConversationDetail,
  ConversationMessage,
  ConversationSummary,
} from '../../contracts/conversations';
import { messageColumns } from './conversation.repository';
import type { ConversationListDto, SendChatDto } from './conversation.dto';

@Injectable()
export class ConversationsService {
  constructor(
    private readonly access: WorkspaceAccess,
    private readonly catalog: ModelCatalogReader,
    private readonly visitors: VisitorAccess,
  ) {}
  scoped<T>(
    actor: ChatActor,
    wid: string,
    bid: string,
    write: boolean,
    work: (m: EntityManager, bot: Awaited<ReturnType<ChatbotRepository['require']>>) => Promise<T>,
  ) {
    if (isVisitor(actor)) return this.visitors.scoped(actor, wid, bid, work);
    return this.access.scoped(actor, wid, false, async (repo, _w, role) => {
      if (write && role === 'viewer')
        throw new ForbiddenException('Playground requests require owner or editor access.');
      const bot = await new ChatbotRepository(repo.manager, wid).require(bid);
      if (write && bot.status === 'paused')
        throw new ConflictException(
          'This chatbot is paused. Resume it before using the playground.',
        );
      return work(repo.manager, bot);
    });
  }
  async require(m: EntityManager, bid: string, id: string, lock = false) {
    const [conversation] = await m.query<
      Array<{
        id: string;
        channel: 'playground' | 'public';
        actor_id: string | null;
        created_at: Date;
        updated_at: Date;
      }>
    >('SELECT * FROM conversations WHERE id=$1 AND chatbot_id=$2' + (lock ? ' FOR UPDATE' : ''), [
      id,
      bid,
    ]);
    if (!conversation) throw new NotFoundException('Conversation not found.');
    return conversation;
  }
  create(actor: Principal, wid: string, bid: string, id: string) {
    return this.scoped(actor, wid, bid, true, async (m) => {
      // Serialize creation per bot to enforce a bounded pilot transcript count.
      await new ChatbotRepository(m, wid).require(bid, true);
      const [existing] = await m.query<
        Array<{ id: string; actor_id: string | null; channel: string }>
      >('SELECT id,actor_id,channel FROM conversations WHERE id=$1 AND chatbot_id=$2', [id, bid]);
      if (existing) {
        if (existing.actor_id !== actor.userId || existing.channel !== 'playground')
          throw new ConflictException('Use a new conversation identifier.');
        return { id };
      }
      const [count] = await m.query<Array<{ total: number }>>(
        'SELECT count(*)::int AS total FROM conversations WHERE chatbot_id=$1',
        [bid],
      );
      if (count!.total >= 1000)
        throw new ConflictException('This chatbot has reached the pilot transcript limit.');
      const inserted = await m.query<Array<{ id: string }>>(
        "INSERT INTO conversations(id,chatbot_id,channel,actor_id) VALUES($1,$2,'playground',$3) ON CONFLICT(id) DO NOTHING RETURNING id",
        [id, bid, actor.userId],
      );
      if (!inserted[0]) throw new ConflictException('Use a new conversation identifier.');
      return { id };
    });
  }
  list(actor: Principal, wid: string, bid: string, input: ConversationListDto) {
    return this.scoped(actor, wid, bid, false, async (m) => {
      const [count] = await m.query<Array<{ total: number }>>(
        'SELECT count(*)::int AS total FROM conversations WHERE chatbot_id=$1 AND ($2::text IS NULL OR channel=$2)',
        [bid, input.channel ?? null],
      );
      const items = await m.query<ConversationSummary[]>(
        `SELECT c.id,c.channel,c.created_at AS "createdAt",c.updated_at AS "updatedAt",coalesce(first.content,'New conversation') AS title,
        CASE WHEN last.state IN ('pending','generating','cancelling') AND last.lease_until<=clock_timestamp() THEN 'interrupted' ELSE last.state END AS state
        FROM conversations c LEFT JOIN LATERAL(SELECT left(content,100) AS content FROM conversation_messages WHERE conversation_id=c.id AND role='user' ORDER BY turn LIMIT 1) first ON true
        LEFT JOIN LATERAL(SELECT state,lease_until FROM conversation_messages WHERE conversation_id=c.id AND role='assistant' ORDER BY turn DESC LIMIT 1) last ON true
        WHERE c.chatbot_id=$1 AND ($2::text IS NULL OR c.channel=$2) ORDER BY c.updated_at DESC,c.id DESC LIMIT 30 OFFSET $3`,
        [bid, input.channel ?? null, (input.page - 1) * 30],
      );
      return { items, total: count!.total, page: input.page, limit: 30 };
    });
  }
  detail(
    actor: ChatActor,
    wid: string,
    bid: string,
    id: string,
    before = 1001,
  ): Promise<ConversationDetail> {
    return this.scoped(actor, wid, bid, false, async (m) => {
      const c = await this.require(m, bid, id);
      const rows = await m.query<ConversationMessage[]>(
        `SELECT ${messageColumns} FROM conversation_messages WHERE conversation_id=$1 AND turn<$2 ORDER BY turn DESC,role ASC LIMIT 50`,
        [id, before],
      );
      rows.reverse();
      return {
        conversation: {
          id: c.id,
          channel: c.channel,
          title: 'Conversation',
          createdAt: c.created_at.toISOString(),
          updatedAt: c.updated_at.toISOString(),
          state: rows.at(-1)?.state ?? null,
        },
        messages: rows,
        nextBeforeTurn: rows[0] && rows[0].turn > 1 ? rows[0].turn : null,
      };
    });
  }
  cancel(actor: ChatActor, wid: string, bid: string, id: string, requestId: string) {
    return this.scoped(actor, wid, bid, true, async (m) => {
      const c = await this.require(m, bid, id);
      if (c.channel !== (isVisitor(actor) ? 'public' : 'playground'))
        throw new ForbiddenException(
          'Public conversations cannot be controlled from the playground.',
        );
      await m.query(
        "UPDATE conversation_messages SET state='cancelling' WHERE conversation_id=$1 AND request_id=$2 AND role='assistant' AND state IN ('pending','generating')",
        [id, requestId],
      );
      return { message: 'Cancellation requested.' };
    });
  }
  claim(actor: ChatActor, wid: string, bid: string, id: string, input: SendChatDto) {
    const content = input.message.normalize('NFC').trim();
    if (!content || content.length > 500 || Buffer.byteLength(content) > 2000)
      throw new BadRequestException('Enter a question up to 500 characters and 2,000 bytes.');
    return this.scoped(actor, wid, bid, true, async (m, bot) => {
      const c = await this.require(m, bid, id, true);
      if (c.channel !== (isVisitor(actor) ? 'public' : 'playground'))
        throw new ForbiddenException('Use a playground conversation.');
      await m.query(
        "UPDATE conversation_messages SET state='interrupted',error_code='CHAT_STREAM_INTERRUPTED',lease_until=NULL WHERE conversation_id=$1 AND role='assistant' AND state IN ('pending','generating','cancelling') AND lease_until<=clock_timestamp()",
        [id],
      );
      const prior = await m.query<ConversationMessage[]>(
        `SELECT ${messageColumns} FROM conversation_messages WHERE conversation_id=$1 AND request_id=$2 ORDER BY role DESC`,
        [id, input.requestId],
      );
      if (prior.length) {
        if (prior[0]?.content !== content)
          throw new ConflictException('This request identifier was used for another question.');
        const reply = prior.find((x) => x.role === 'assistant')!;
        if (['pending', 'generating', 'cancelling'].includes(reply.state))
          throw new ConflictException('This response is still running. Refresh the transcript.');
        return { bot, model: null, reply, history: [], fresh: false };
      }
      const [active] = await m.query<Array<{ id: string }>>(
        "SELECT id FROM conversation_messages WHERE conversation_id=$1 AND role='assistant' AND state IN ('pending','generating','cancelling')",
        [id],
      );
      if (active)
        throw new ConflictException(
          'Wait for the current response or stop it before sending another message.',
        );
      const [last] = await m.query<Array<{ turn: number }>>(
        'SELECT coalesce(max(turn),0)::int AS turn FROM conversation_messages WHERE conversation_id=$1',
        [id],
      );
      if (last!.turn >= (isVisitor(actor) ? 50 : 1000))
        throw new ConflictException('Start a new conversation to continue.');
      const model = await this.catalog.require(m, bot.modelKey);
      const history = await m.query<Array<{ role: 'user' | 'assistant'; content: string }>>(
        `SELECT role,content FROM conversation_messages msg WHERE conversation_id=$1 AND EXISTS(SELECT 1 FROM conversation_messages answer WHERE answer.conversation_id=msg.conversation_id AND answer.request_id=msg.request_id AND answer.role='assistant' AND answer.state='completed') ORDER BY turn DESC,role ASC LIMIT 12`,
        [id],
      );
      history.reverse();
      await m.query(
        "INSERT INTO conversation_messages(conversation_id,request_id,turn,role,content,state) VALUES($1,$2,$3,'user',$4,'completed')",
        [id, input.requestId, last!.turn + 1, content],
      );
      const [reply] = await m.query<ConversationMessage[]>(
        `INSERT INTO conversation_messages(conversation_id,request_id,turn,role,state,model_key,lease_until) VALUES($1,$2,$3,'assistant','pending',$4,clock_timestamp()+interval '120 seconds') RETURNING id,request_id AS "requestId",turn,role,content,state,citations,model_key AS "modelKey",usage_operation_id AS "usageOperationId",error_code AS "errorCode",created_at AS "createdAt"`,
        [id, input.requestId, last!.turn + 1, model.key],
      );
      await m.query('UPDATE conversations SET updated_at=clock_timestamp() WHERE id=$1', [id]);
      return { bot, model, reply: reply!, history, fresh: true };
    });
  }
}
