import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { AuthorizationService } from '../authorization/services/authorization.service';
import type { Principal } from '../auth/interfaces/auth.types';
import { MeteredEmbeddingProvider } from '../ai-providers/metered-embedding.service';
import { UsageAccounting } from './usage-accounting.service';
import type { ReconcileUsageDto, UsageCapDto, UsagePolicyDto } from './usage.dto';
@Injectable()
export class UsageService {
  constructor(
    private readonly access: WorkspaceAccess,
    private readonly accounting: UsageAccounting,
    private readonly embeddings: MeteredEmbeddingProvider,
    private readonly authorization: AuthorizationService,
    private readonly database: DataSource,
  ) {}
  snapshot(actor: Principal, wid: string) {
    return this.access.scoped(actor, wid, false, (repo) =>
      this.accounting.snapshot(wid, repo.manager),
    );
  }
  cap(actor: Principal, wid: string, input: UsageCapDto, botId?: string) {
    return this.access.scoped(actor, wid, true, (repo) =>
      this.accounting.changePolicy(
        repo.manager,
        wid,
        input.expectedVersion,
        { cap: input.cap },
        botId,
      ),
    );
  }
  async recover(actor: Principal, wid: string) {
    await this.access.scoped(actor, wid, true, () => Promise.resolve(undefined));
    return this.embeddings.recover(wid);
  }
  workspaces() {
    return this.database.query<Array<{ id: string; name: string }>>(
      "SELECT id,name FROM workspaces WHERE state='active' ORDER BY name,id LIMIT 500",
    );
  }
  adminSnapshot(wid: string) {
    return this.accounting.snapshot(wid);
  }
  policy(actor: Principal, wid: string, input: UsagePolicyDto) {
    if (!input.controls) throw new BadRequestException('Request controls are required.');
    return this.authorization.mutate(actor, ['usage.manage'], [], (_r, _a, scope) =>
      this.accounting.changePolicy(scope.manager, wid, input.expectedVersion, {
        allowance: input.allowance,
        controls: input.controls,
      }),
    );
  }
  reconcile(actor: Principal, wid: string, id: string, input: ReconcileUsageDto) {
    if (input.reason.trim().length < 10)
      throw new BadRequestException(
        'Provide a meaningful receipt reference and reconciliation reason.',
      );
    return this.authorization.mutate(actor, ['usage.manage'], [], async (_r, _a, scope) => {
      const op = await this.accounting.operation(wid, id, scope.manager);
      if (op.state !== 'uncertain')
        throw new BadRequestException('Only uncertain requests can be reconciled.');
      const resolution = { actor: actor.userId, reason: input.reason.trim() };
      if (input.outcome === 'unused')
        await this.accounting.finish(op, { unused: true }, resolution, scope.manager);
      else {
        if (input.inputTokens == null || input.outputTokens == null)
          throw new BadRequestException('Provide both token counts from the provider receipt.');
        await this.accounting.finish(
          op,
          { inputTokens: input.inputTokens, outputTokens: input.outputTokens },
          resolution,
          scope.manager,
        );
      }
      return { message: 'Usage request reconciled.' };
    });
  }
}
