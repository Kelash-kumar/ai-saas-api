import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceAccess } from './workspace-access.service';
import { WorkspaceEntity } from './entities/workspace.entity';
import type { AddWorkspaceMemberDto, MemberRoleDto } from './workspace.dto';

@Injectable()
export class WorkspacesService {
  constructor(private readonly access: WorkspaceAccess) {}
  list(principal: Principal) {
    return this.access.directory(principal, (repository) => repository.list(principal.userId));
  }
  create(principal: Principal, name: string) {
    return this.access.directory(
      principal,
      async (repository) => {
        if ((await repository.ownedCount(principal.userId)) >= 5)
          throw new BadRequestException('You can own up to five workspaces.');
        const id = randomUUID();
        await repository.manager.query("SELECT set_config('app.workspace_id',$1,true)", [id]);
        const workspace = await repository.manager
          .getRepository(WorkspaceEntity)
          .save({ id, name, ownerId: principal.userId, state: 'active' });
        return { ...workspace, role: 'owner' as const };
      },
      true,
    );
  }
  get(principal: Principal, id: string) {
    return this.access.scoped(principal, id, false, (_repository, workspace, role) =>
      Promise.resolve({ ...workspace, role }),
    );
  }
  rename(principal: Principal, id: string, name: string) {
    return this.access.scoped(principal, id, true, async (repository, workspace) => {
      workspace.name = name;
      return {
        ...(await repository.manager.getRepository(WorkspaceEntity).save(workspace)),
        role: 'owner' as const,
      };
    });
  }
  members(principal: Principal, id: string) {
    return this.access.scoped(principal, id, false, (repository, workspace) =>
      repository.members(workspace),
    );
  }
  addMember(principal: Principal, id: string, input: AddWorkspaceMemberDto) {
    return this.access.scoped(principal, id, true, async (repository, workspace) => {
      const users = await repository.manager.query<Array<{ id: string }>>(
        "SELECT id FROM users WHERE email=$1 AND status='active' AND deleted_at IS NULL AND email_verified_at IS NOT NULL",
        [input.email],
      );
      const target = users[0];
      if (!target || target.id === workspace.ownerId)
        throw new BadRequestException('Choose an existing verified user other than the owner.');
      if ((await repository.members(workspace)).length >= 50)
        throw new BadRequestException('Workspace member limit reached.');
      await repository.manager.query(
        `INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,$3)
        ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=excluded.role`,
        [id, target.id, input.role],
      );
      return repository.members(workspace);
    });
  }
  changeMember(principal: Principal, id: string, userId: string, input: MemberRoleDto) {
    return this.access.scoped(principal, id, true, async (repository, workspace) => {
      if (userId === workspace.ownerId)
        throw new BadRequestException('Use transfer ownership to change the owner.');
      await repository.manager.query(
        'UPDATE workspace_members SET role=$3 WHERE workspace_id=$1 AND user_id=$2',
        [id, userId, input.role],
      );
      return repository.members(workspace);
    });
  }
  removeMember(principal: Principal, id: string, userId: string) {
    return this.access.scoped(principal, id, true, async (repository, workspace) => {
      if (userId === workspace.ownerId)
        throw new BadRequestException('The owner cannot be removed.');
      await repository.manager.query(
        'DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2',
        [id, userId],
      );
      return repository.members(workspace);
    });
  }
  transfer(principal: Principal, id: string, userId: string) {
    return this.access.scoped(
      principal,
      id,
      true,
      async (repository, workspace) => {
        if (userId === principal.userId)
          throw new BadRequestException('You already own this workspace.');
        const members = await repository.members(workspace);
        if (!members.some((member) => member.userId === userId))
          throw new BadRequestException('Add the new owner as a member first.');
        await repository.manager.query(
          'DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2',
          [id, userId],
        );
        await repository.manager.query(
          "INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'editor')",
          [id, principal.userId],
        );
        workspace.ownerId = userId;
        await repository.manager.getRepository(WorkspaceEntity).save(workspace);
        return { ...workspace, role: 'editor' as const };
      },
      userId,
    );
  }
  remove(principal: Principal, id: string) {
    return this.access.scoped(principal, id, true, async (repository) => {
      const history = await repository.manager.query<Array<{ id: string }>>(
        'SELECT id FROM usage_operations WHERE workspace_id=$1 LIMIT 1',
        [id],
      );
      if (history.length)
        throw new ConflictException(
          'Usage history must be retained. Pause chatbots instead of deleting this workspace.',
        );
      const periods = await repository.manager.query<Array<{ workspace_id: string }>>(
        'SELECT workspace_id FROM usage_periods WHERE workspace_id=$1 LIMIT 1',
        [id],
      );
      if (periods.length)
        throw new ConflictException(
          'Usage history must be retained. Pause chatbots instead of deleting this workspace.',
        );
      const sources = await repository.manager.query<Array<{ id: string }>>(
        'SELECT s.id FROM knowledge_sources s JOIN chatbots b ON b.id=s.chatbot_id WHERE b.workspace_id=$1 LIMIT 1',
        [id],
      );
      if (sources.length)
        throw new ConflictException(
          'Remove chatbot knowledge sources before deleting this workspace.',
        );
      await repository.manager.getRepository(WorkspaceEntity).delete(id);
      return { message: 'Workspace deleted.' };
    });
  }
}
