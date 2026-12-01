import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceRepository } from './workspace.repository';
import type { WorkspaceRole } from './workspace.repository';
import type { WorkspaceEntity } from './entities/workspace.entity';

@Injectable()
export class WorkspaceAccess {
  constructor(private readonly source: DataSource) {}
  async verified(manager: EntityManager, userId: string, lock = false): Promise<void> {
    const users = await manager.query<
      Array<{ email_verified_at: Date | null; status: string; deleted_at: Date | null }>
    >(
      'SELECT email_verified_at,status,deleted_at FROM users WHERE id=$1' +
        (lock ? ' FOR UPDATE' : ''),
      [userId],
    );
    const user = users[0];
    if (!user || user.deleted_at || user.status !== 'active' || !user.email_verified_at) {
      throw new ForbiddenException({
        code: 'EMAIL_VERIFICATION_REQUIRED',
        message: 'Verify your email before using workspaces.',
      });
    }
  }
  directory<T>(
    principal: Principal,
    work: (repository: WorkspaceRepository) => Promise<T>,
    lockActor = false,
  ): Promise<T> {
    return this.source.transaction(async (manager) => {
      await this.verified(manager, principal.userId, lockActor);
      await manager.query(
        "SELECT set_config('app.workspace_actor',$1,true),set_config('app.workspace_id','',true)",
        [principal.userId],
      );
      await manager.query('SET LOCAL ROLE ai_saas_workspace');
      await manager.query("SELECT set_config('app.workspace_role','',true)");
      return work(new WorkspaceRepository(manager));
    });
  }
  scoped<T>(
    principal: Principal,
    workspaceId: string,
    ownerOnly: boolean,
    work: (
      repository: WorkspaceRepository,
      workspace: WorkspaceEntity,
      role: WorkspaceRole,
    ) => Promise<T>,
    lockTargetUser?: string,
  ): Promise<T> {
    return this.source.transaction(async (manager) => {
      await this.verified(manager, principal.userId);
      await manager.query(
        "SELECT set_config('app.workspace_actor',$1,true),set_config('app.workspace_id',$2,true)",
        [principal.userId, workspaceId],
      );
      await manager.query('SET LOCAL ROLE ai_saas_workspace');
      await manager.query("SELECT set_config('app.workspace_role','',true)");
      const repository = new WorkspaceRepository(manager);
      const workspace = await repository.workspace(workspaceId, ownerOnly);
      if (!workspace) throw new NotFoundException('Workspace not found');
      const role = await repository.role(workspace, principal.userId);
      if (!role) throw new NotFoundException('Workspace not found');
      await manager.query("SELECT set_config('app.workspace_role',$1,true)", [role]);
      if (ownerOnly && role !== 'owner')
        throw new ForbiddenException('Only the workspace owner can perform this action.');
      if (lockTargetUser) {
        // Check the destination identity only after authorizing the source workspace.
        await manager.query('SET LOCAL ROLE NONE');
        await this.verified(manager, lockTargetUser, true);
        await manager.query('SET LOCAL ROLE ai_saas_workspace');
      }
      return work(repository, workspace, role);
    });
  }
}
