import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { Citation } from '../../contracts/chat-v1';
import type { ConversationMessage, MessageState } from '../../contracts/conversations';
import { UsageAccounting, type UsageOperation } from '../usage/usage-accounting.service';
export const activeStates = ['pending', 'generating', 'cancelling'];
export const messageColumns = `id,request_id AS "requestId",turn,role,content,
  CASE WHEN state IN ('pending','generating','cancelling') AND lease_until<=clock_timestamp() THEN 'interrupted' ELSE state END AS state,
  citations,model_key AS "modelKey",usage_operation_id AS "usageOperationId",error_code AS "errorCode",created_at AS "createdAt"`;
export interface RuntimeTurn {
  workspaceId: string;
  botId: string;
  conversationId: string;
  requestId: string;
}
@Injectable()
export class ConversationRuntimeRepository {
  constructor(
    private readonly database: DataSource,
    private readonly accounting: UsageAccounting,
  ) {}
  private scope<T>(turn: RuntimeTurn, work: (m: EntityManager) => Promise<T>): Promise<T> {
    return this.database.transaction(async (m) => {
      await m.query("SELECT id FROM workspaces WHERE id=$1 AND state='active' FOR KEY SHARE", [
        turn.workspaceId,
      ]);
      await m.query(
        "SELECT set_config('app.chat_workspace',$1,true),set_config('app.chat_bot',$2,true)",
        [turn.workspaceId, turn.botId],
      );
      await m.query('SET LOCAL ROLE ai_saas_chat');
      return work(m);
    });
  }
  async touch(
    turn: RuntimeTurn,
    patch?: { content?: string; operation?: UsageOperation },
  ): Promise<MessageState> {
    return this.scope(turn, async (m) => {
      const rows = await m.query<Array<{ state: MessageState }>>(
        `WITH changed AS (UPDATE conversation_messages SET
        content=coalesce($3,content),usage_operation_id=coalesce($4,usage_operation_id),
        state=CASE WHEN $4::uuid IS NOT NULL AND state='pending' THEN 'generating' ELSE state END,
        lease_until=clock_timestamp()+interval '120 seconds'
        WHERE conversation_id=$1 AND request_id=$2 AND role='assistant' AND state IN ('pending','generating','cancelling') AND lease_until>clock_timestamp()
        RETURNING state) SELECT state FROM changed`,
        [turn.conversationId, turn.requestId, patch?.content ?? null, patch?.operation?.id ?? null],
      );
      if (!rows[0]) throw new NotFoundException('This generation is no longer active.');
      return rows[0].state;
    });
  }
  async finish(
    turn: RuntimeTurn,
    input: {
      content: string;
      state: 'completed' | 'cancelled' | 'failed';
      citations: Citation[];
      errorCode?: string;
      operation?: UsageOperation;
      usage?: { inputTokens: number; outputTokens: number; providerRequestId?: string };
      unused?: boolean;
    },
  ) {
    return this.scope(turn, async (m) => {
      // Financial settlement and the terminal transcript commit together.
      await m.query('SELECT id FROM conversations WHERE id=$1 FOR UPDATE', [turn.conversationId]);
      if (input.operation)
        await this.accounting.finish(
          input.operation,
          input.usage ?? { unused: input.unused === true },
          undefined,
          m,
        );
      await m.query('SET LOCAL ROLE ai_saas_chat');
      const rows = await m.query<ConversationMessage[]>(
        `WITH changed AS (UPDATE conversation_messages SET content=$3,state=$4,citations=$5,error_code=$6,lease_until=NULL,
        usage_operation_id=coalesce($7,usage_operation_id) WHERE conversation_id=$1 AND request_id=$2 AND role='assistant' AND state IN ('pending','generating','cancelling')
        RETURNING *) SELECT ${messageColumns} FROM changed`,
        [
          turn.conversationId,
          turn.requestId,
          input.content,
          input.state,
          JSON.stringify(input.citations),
          input.errorCode ?? null,
          input.operation?.id ?? null,
        ],
      );
      await m.query('UPDATE conversations SET updated_at=clock_timestamp() WHERE id=$1', [
        turn.conversationId,
      ]);
      return rows[0] ?? null;
    });
  }
}
