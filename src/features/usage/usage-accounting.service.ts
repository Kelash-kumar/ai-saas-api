import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AuthConfig } from '../../core/config/auth-config.service';
import {
  creditCost,
  type CreditPrice,
  type UsageControls,
  type UsageKind,
  type UsageSnapshot,
} from '../../contracts/usage-v1';
import { UsageError } from './usage-error';

export interface UsageContext {
  workspaceId: string;
  chatbotId: string;
  operationKey: string;
  visitorKey?: string;
}
export interface UsageAdmission extends UsageContext {
  fingerprint: string;
  kind: UsageKind;
  modelKey: string;
  price: CreditPrice;
  inputTokens: number;
  outputTokens: number;
}
export interface UsageOperation {
  visitor_hash: string | null;
  kind: UsageKind;
  model_key: string;
  id: string;
  workspace_id: string;
  chatbot_id: string;
  operation_key: string;
  fingerprint: string;
  state: string;
  period: string;
  price: CreditPrice;
  budget: { inputTokens: number; outputTokens: number };
  reserved_units: string;
  result_key: string | null;
  input_tokens: string | null;
  output_tokens: string | null;
}
interface Policy {
  monthly_allowance: string;
  monthly_cap: string | null;
  controls: UsageControls;
  version: number;
}

@Injectable()
export class UsageAccounting {
  constructor(
    private readonly source: DataSource,
    private readonly auth: AuthConfig,
  ) {}
  private async transaction<T>(
    workspaceId: string,
    work: (m: EntityManager) => Promise<T>,
    existing?: EntityManager,
  ): Promise<T> {
    const run = async (m: EntityManager) => {
      await m.query('SET LOCAL ROLE NONE');
      await m.query("SELECT set_config('app.usage_workspace',$1,true)", [workspaceId]);
      const rows = await m.query<Array<{ id: string }>>(
        "SELECT id FROM workspaces WHERE id=$1 AND state='active' FOR KEY SHARE",
        [workspaceId],
      );
      if (!rows[0]) throw new NotFoundException('Workspace not found.');
      await m.query('SET LOCAL ROLE ai_saas_usage');
      return work(m);
    };
    const result = existing ? await run(existing) : await this.source.transaction(run);
    if (existing) await existing.query('SET LOCAL ROLE NONE');
    return result;
  }
  private async policy(m: EntityManager, wid: string): Promise<Policy> {
    await m.query(
      'INSERT INTO workspace_usage_policies(workspace_id) VALUES($1) ON CONFLICT DO NOTHING',
      [wid],
    );
    const [row] = await m.query<Policy[]>(
      'SELECT * FROM workspace_usage_policies WHERE workspace_id=$1 FOR UPDATE',
      [wid],
    );
    if (!row) throw new Error('Usage policy unavailable');
    return row;
  }
  async changePolicy(
    m: EntityManager,
    wid: string,
    expectedVersion: number,
    changes: { cap?: number | null; allowance?: number; controls?: UsageControls },
    botId?: string,
  ) {
    await m.query("SELECT set_config('app.usage_workspace',$1,true)", [wid]);
    // The caller has already authorized this mutation in its transaction.
    // Lock parents as the application role; the usage role cannot update parent rows.
    await m.query('SET LOCAL ROLE NONE');
    const rows = await m.query<Array<{ id: string }>>(
      "SELECT id FROM workspaces WHERE id=$1 AND state='active' FOR KEY SHARE",
      [wid],
    );
    if (!rows[0]) throw new NotFoundException('Workspace not found.');
    if (botId) {
      const bots = await m.query<Array<{ id: string }>>(
        'SELECT id FROM chatbots WHERE id=$1 AND workspace_id=$2 FOR KEY SHARE',
        [botId, wid],
      );
      if (!bots[0]) throw new NotFoundException('Chatbot not found.');
    }
    await m.query('SET LOCAL ROLE ai_saas_usage');
    const p = await this.policy(m, wid);
    if (botId) {
      await m.query(
        'INSERT INTO bot_usage_limits(workspace_id,chatbot_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [wid, botId],
      );
      const updated = await m.query<Array<{ chatbot_id: string }>>(
        'WITH changed AS (UPDATE bot_usage_limits SET monthly_cap=$3,version=version+1 WHERE workspace_id=$1 AND chatbot_id=$2 AND version=$4 RETURNING chatbot_id) SELECT chatbot_id FROM changed',
        [wid, botId, changes.cap, expectedVersion],
      );
      if (!updated[0]) throw new ConflictException('Limits changed. Reload before saving.');
    } else {
      if (p.version !== expectedVersion)
        throw new ConflictException('Limits changed. Reload before saving.');
      await m.query(
        'UPDATE workspace_usage_policies SET monthly_cap=$2,monthly_allowance=$3,controls=$4,version=version+1 WHERE workspace_id=$1',
        [
          wid,
          changes.cap === undefined ? p.monthly_cap : changes.cap,
          changes.allowance ?? p.monthly_allowance,
          JSON.stringify(changes.controls ?? p.controls),
        ],
      );
    }
    await m.query('SET LOCAL ROLE NONE');
    return { message: 'Usage limits saved.' };
  }
  operation(workspaceId: string, id: string, manager?: EntityManager): Promise<UsageOperation> {
    return this.transaction(
      workspaceId,
      async (m) => {
        const [op] = await m.query<UsageOperation[]>(
          'SELECT * FROM usage_operations WHERE id=$1 AND workspace_id=$2',
          [id, workspaceId],
        );
        if (!op) throw new NotFoundException('Usage request not found.');
        return op;
      },
      manager,
    );
  }
  private async move(m: EntityManager, op: UsageOperation, charged: number): Promise<void> {
    const rows = await m.query<Array<{ scope_key: string }>>(
      `WITH changed AS (UPDATE usage_periods SET held_units=held_units-$4,spent_units=spent_units+$5
      WHERE workspace_id=$1 AND period=$2 AND scope_key=ANY($3::text[]) RETURNING scope_key) SELECT scope_key FROM changed`,
      [
        op.workspace_id,
        op.period,
        ['workspace', 'bot:' + op.chatbot_id],
        op.reserved_units,
        charged,
      ],
    );
    if (rows.length !== 2) throw new Error('Usage period aggregate is incomplete');
  }
  private async expire(m: EntityManager, wid: string): Promise<void> {
    const rows = await m.query<UsageOperation[]>(
      "SELECT * FROM usage_operations WHERE workspace_id=$1 AND state IN ('reserved','dispatched') AND lease_until<=clock_timestamp() FOR UPDATE",
      [wid],
    );
    for (const op of rows) {
      if (op.state === 'reserved') await this.move(m, op, 0);
      await m.query(
        'UPDATE usage_operations SET state=$2,lease_until=NULL,updated_at=clock_timestamp() WHERE id=$1',
        [op.id, op.state === 'reserved' ? 'released' : 'uncertain'],
      );
    }
  }
  async admit(input: UsageAdmission): Promise<{ operation: UsageOperation; fresh: boolean }> {
    if (
      !input.operationKey ||
      input.operationKey.length > 200 ||
      !/^[a-f0-9]{64}$/.test(input.fingerprint)
    )
      throw new Error('Invalid usage identity');
    const reserved = creditCost(input.inputTokens, input.outputTokens, input.price);
    const visitor = input.visitorKey
      ? createHmac('sha256', this.auth.settings.csrfKey)
          .update(input.workspaceId + ':' + input.chatbotId + ':' + input.visitorKey)
          .digest('hex')
      : null;
    return this.transaction(input.workspaceId, async (m) => {
      await m.query('SET LOCAL ROLE NONE');
      const bots = await m.query<Array<{ id: string }>>(
        "SELECT id FROM chatbots WHERE id=$1 AND workspace_id=$2 AND status<>'deleting' FOR KEY SHARE",
        [input.chatbotId, input.workspaceId],
      );
      if (!bots[0]) throw new NotFoundException('Chatbot not found.');
      await m.query('SET LOCAL ROLE ai_saas_usage');
      const policy = await this.policy(m, input.workspaceId);
      await this.expire(m, input.workspaceId);
      const [existing] = await m.query<UsageOperation[]>(
        "SELECT * FROM usage_operations WHERE workspace_id=$1 AND operation_key=$2 AND state<>'released'",
        [input.workspaceId, input.operationKey],
      );
      if (existing) {
        if (
          existing.fingerprint !== input.fingerprint ||
          existing.chatbot_id !== input.chatbotId ||
          existing.model_key !== input.modelKey ||
          existing.kind !== input.kind ||
          existing.visitor_hash !== visitor
        )
          throw new UsageError(
            'USAGE_REQUEST_MISMATCH',
            'This request identifier was already used for different content.',
            409,
          );
        return { operation: existing, fresh: false };
      }
      // A released attempt is proof that no provider work ran, but its identity must remain immutable.
      const [previous] = await m.query<Array<UsageOperation & { attempt: number }>>(
        'SELECT * FROM usage_operations WHERE workspace_id=$1 AND operation_key=$2 ORDER BY attempt DESC LIMIT 1',
        [input.workspaceId, input.operationKey],
      );
      if (
        previous &&
        (previous.fingerprint !== input.fingerprint ||
          previous.chatbot_id !== input.chatbotId ||
          previous.model_key !== input.modelKey ||
          previous.kind !== input.kind ||
          previous.visitor_hash !== visitor)
      )
        throw new UsageError(
          'USAGE_REQUEST_MISMATCH',
          'Use a new request identifier for different content.',
          409,
        );
      const clock = await m.query<Array<{ period: string }>>(
        "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-01') AS period",
      );
      const period = clock[0]!.period;
      for (const key of ['workspace', 'bot:' + input.chatbotId])
        await m.query(
          'INSERT INTO usage_periods(workspace_id,period,scope_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [input.workspaceId, period, key],
        );
      const periods = await m.query<
        Array<{ scope_key: string; spent_units: string; held_units: string }>
      >(
        'SELECT * FROM usage_periods WHERE workspace_id=$1 AND period=$2 AND scope_key=ANY($3::text[])',
        [input.workspaceId, period, ['workspace', 'bot:' + input.chatbotId]],
      );
      const [botLimit] = await m.query<Array<{ monthly_cap: string | null }>>(
        'SELECT monthly_cap FROM bot_usage_limits WHERE chatbot_id=$1',
        [input.chatbotId],
      );
      const workspaceLimit = Math.min(
        Number(policy.monthly_allowance),
        policy.monthly_cap === null ? Infinity : Number(policy.monthly_cap),
      );
      for (const p of periods) {
        const limit =
          p.scope_key === 'workspace'
            ? workspaceLimit
            : Math.min(
                workspaceLimit,
                botLimit?.monthly_cap == null ? Infinity : Number(botLimit.monthly_cap),
              );
        if (Number(p.spent_units) + Number(p.held_units) + reserved > limit)
          throw new UsageError(
            'USAGE_BUDGET_EXCEEDED',
            p.scope_key === 'workspace'
              ? 'Workspace credits are insufficient for this request. Review Usage & limits.'
              : 'This chatbot has reached its monthly spending cap.',
          );
      }
      const active = await m.query<Array<{ chatbot_id: string; visitor_hash: string | null }>>(
        "SELECT chatbot_id,visitor_hash FROM usage_operations WHERE workspace_id=$1 AND state IN ('reserved','dispatched') AND lease_until>clock_timestamp()",
        [input.workspaceId],
      );
      const c = policy.controls;
      if (
        active.length >= c.workspaceConcurrency ||
        active.filter((x) => x.chatbot_id === input.chatbotId).length >= c.botConcurrency ||
        (visitor && active.filter((x) => x.visitor_hash === visitor).length >= c.visitorConcurrency)
      )
        throw new UsageError(
          'USAGE_CONCURRENCY_LIMIT',
          'Other AI requests are still running. Try again shortly.',
        );
      await m.query(
        "DELETE FROM usage_rate_buckets WHERE workspace_id=$1 AND window_start<date_trunc('minute',clock_timestamp())-interval '2 minutes'",
        [input.workspaceId],
      );
      const scopes: Array<[string, number]> = [
        ['workspace', c.workspaceRpm],
        ['bot:' + input.chatbotId, c.botRpm],
      ];
      if (visitor) scopes.push(['visitor:' + input.chatbotId + ':' + visitor, c.visitorRpm]);
      for (const [key, limit] of scopes) {
        const [bucket] = await m.query<Array<{ hits: number }>>(
          "INSERT INTO usage_rate_buckets(workspace_id,scope_key,window_start,hits) VALUES($1,$2,date_trunc('minute',clock_timestamp()),1) ON CONFLICT(workspace_id,scope_key,window_start) DO UPDATE SET hits=usage_rate_buckets.hits+1 RETURNING hits",
          [input.workspaceId, key],
        );
        if (bucket!.hits > limit)
          throw new UsageError(
            'USAGE_RATE_LIMIT',
            'AI request limit reached. Try again in one minute.',
          );
      }
      await m.query(
        'UPDATE usage_periods SET held_units=held_units+$4 WHERE workspace_id=$1 AND period=$2 AND scope_key=ANY($3::text[])',
        [input.workspaceId, period, ['workspace', 'bot:' + input.chatbotId], reserved],
      );
      const [operation] = await m.query<UsageOperation[]>(
        `INSERT INTO usage_operations(id,workspace_id,chatbot_id,operation_key,attempt,fingerprint,kind,model_key,period,price,budget,reserved_units,state,lease_until,visitor_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'reserved',clock_timestamp()+interval '120 seconds',$13) RETURNING *`,
        [
          randomUUID(),
          input.workspaceId,
          input.chatbotId,
          input.operationKey,
          (previous?.attempt ?? 0) + 1,
          input.fingerprint,
          input.kind,
          input.modelKey,
          period,
          JSON.stringify(input.price),
          JSON.stringify({ inputTokens: input.inputTokens, outputTokens: input.outputTokens }),
          reserved,
          visitor,
        ],
      );
      return { operation: operation!, fresh: true };
    });
  }
  async dispatch(op: UsageOperation): Promise<void> {
    await this.transaction(op.workspace_id, async (m) => {
      await this.policy(m, op.workspace_id);
      const rows = await m.query<Array<{ id: string }>>(
        "WITH changed AS (UPDATE usage_operations SET state='dispatched',updated_at=clock_timestamp() WHERE id=$1 AND state='reserved' AND lease_until>clock_timestamp() RETURNING id) SELECT id FROM changed",
        [op.id],
      );
      if (!rows[0])
        throw new UsageError(
          'USAGE_IN_PROGRESS',
          'This reservation expired or has already been dispatched.',
          409,
        );
    });
  }
  async finish(
    op: UsageOperation,
    result:
      | {
          inputTokens: number;
          outputTokens: number;
          resultKey?: string;
          providerRequestId?: string;
        }
      | { unused: boolean; providerRequestId?: string },
    resolution?: { actor: string; reason: string },
    manager?: EntityManager,
  ): Promise<void> {
    await this.transaction(
      op.workspace_id,
      async (m) => {
        await this.policy(m, op.workspace_id);
        const [current] = await m.query<UsageOperation[]>(
          'SELECT * FROM usage_operations WHERE id=$1 FOR UPDATE',
          [op.id],
        );
        if (!current) throw new NotFoundException('Usage request not found.');
        if (['settled', 'released'].includes(current.state)) return;
        if ('unused' in result) {
          if (result.unused) await this.move(m, current, 0);
          await m.query(
            'UPDATE usage_operations SET state=$2,lease_until=NULL,resolution=$3,provider_request_id=coalesce($4,provider_request_id),updated_at=clock_timestamp() WHERE id=$1',
            [
              op.id,
              result.unused ? 'released' : 'uncertain',
              resolution
                ? JSON.stringify({
                    ...resolution,
                    outcome: result.unused ? 'unused' : 'uncertain',
                    at: new Date().toISOString(),
                  })
                : null,
              result.providerRequestId ?? null,
            ],
          );
          return;
        }
        if (current.state === 'reserved')
          throw new UsageError(
            'USAGE_RECEIPT_INVALID',
            'Only a dispatched request can have billable usage.',
            409,
          );
        const cost = creditCost(result.inputTokens, result.outputTokens, current.price);
        if (
          result.inputTokens > current.budget.inputTokens ||
          result.outputTokens > current.budget.outputTokens ||
          cost > Number(current.reserved_units)
        )
          throw new UsageError(
            'USAGE_RECEIPT_INVALID',
            'Provider usage exceeds the reservation. Credits remain held for review.',
            409,
          );
        await this.move(m, current, cost);
        await m.query(
          "UPDATE usage_operations SET state='settled',charged_units=$2,input_tokens=$3,output_tokens=$4,result_key=$5,provider_request_id=$6,lease_until=NULL,resolution=$7,updated_at=clock_timestamp() WHERE id=$1",
          [
            op.id,
            cost,
            result.inputTokens,
            result.outputTokens,
            result.resultKey ?? null,
            result.providerRequestId ?? null,
            resolution
              ? JSON.stringify({ ...resolution, outcome: 'settled', at: new Date().toISOString() })
              : null,
          ],
        );
      },
      manager,
    );
  }
  async pending(workspaceId: string): Promise<UsageOperation[]> {
    return this.transaction(workspaceId, async (m) => {
      await this.policy(m, workspaceId);
      await this.expire(m, workspaceId);
      return m.query<UsageOperation[]>(
        "SELECT * FROM usage_operations WHERE workspace_id=$1 AND state='uncertain' ORDER BY created_at LIMIT 20",
        [workspaceId],
      );
    });
  }
  async snapshot(workspaceId: string, manager?: EntityManager): Promise<UsageSnapshot> {
    return this.transaction(
      workspaceId,
      async (m) => {
        const p = await this.policy(m, workspaceId);
        await this.expire(m, workspaceId);
        const [clock] = await m.query<Array<{ period: string; reset: string }>>(
          "SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-01') AS period,to_char(date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')+interval '1 month','YYYY-MM-DD')||'T00:00:00Z' AS reset",
        );
        const periods = await m.query<
          Array<{ scope_key: string; spent_units: string; held_units: string }>
        >('SELECT * FROM usage_periods WHERE workspace_id=$1 AND period=$2', [
          workspaceId,
          clock!.period,
        ]);
        const total = periods.find((x) => x.scope_key === 'workspace');
        const [outstanding] = await m.query<Array<{ held: string }>>(
          "SELECT coalesce(sum(held_units),0)::text AS held FROM usage_periods WHERE workspace_id=$1 AND scope_key='workspace'",
          [workspaceId],
        );
        const limit = Math.min(
          Number(p.monthly_allowance),
          p.monthly_cap === null ? Infinity : Number(p.monthly_cap),
        );
        const bots = await m.query<
          Array<{ id: string; name: string; monthly_cap: string | null; version: number | null }>
        >(
          'SELECT b.id,b.name,l.monthly_cap,l.version FROM chatbots b LEFT JOIN bot_usage_limits l ON l.chatbot_id=b.id WHERE b.workspace_id=$1 ORDER BY b.name',
          [workspaceId],
        );
        const ops = await m.query<
          Array<
            UsageOperation & {
              kind: UsageKind;
              model_key: string;
              charged_units: string | null;
              created_at: Date;
            }
          >
        >(
          "SELECT * FROM ((SELECT * FROM usage_operations WHERE workspace_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50) UNION (SELECT * FROM usage_operations WHERE workspace_id=$1 AND state='uncertain' ORDER BY created_at,id LIMIT 50)) recent ORDER BY created_at DESC,id DESC",
          [workspaceId],
        );
        return {
          period: clock!.period,
          resetsAt: clock!.reset,
          policy: {
            allowance: Number(p.monthly_allowance),
            cap: p.monthly_cap === null ? null : Number(p.monthly_cap),
            version: p.version,
            controls: p.controls,
          },
          totals: {
            spent: Number(total?.spent_units ?? 0),
            held: Number(total?.held_units ?? 0),
            outstandingHeld: Number(outstanding?.held ?? 0),
            limit,
            remaining: Math.max(
              0,
              limit - Number(total?.spent_units ?? 0) - Number(total?.held_units ?? 0),
            ),
          },
          bots: bots.map((b) => {
            const usage = periods.find((x) => x.scope_key === 'bot:' + b.id);
            return {
              id: b.id,
              name: b.name,
              cap: b.monthly_cap === null ? null : Number(b.monthly_cap),
              version: b.version ?? 0,
              spent: Number(usage?.spent_units ?? 0),
              held: Number(usage?.held_units ?? 0),
            };
          }),
          operations: ops.map((o) => ({
            id: o.id,
            chatbotId: o.chatbot_id,
            kind: o.kind,
            modelKey: o.model_key,
            state: o.state,
            reserved: Number(o.reserved_units),
            charged: o.charged_units === null ? null : Number(o.charged_units),
            inputTokens: o.input_tokens === null ? null : Number(o.input_tokens),
            outputTokens: o.output_tokens === null ? null : Number(o.output_tokens),
            createdAt: o.created_at.toISOString(),
          })),
        };
      },
      manager,
    );
  }
}
