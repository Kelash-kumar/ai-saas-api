import type { EntityManager } from 'typeorm';
import { WorkspaceEntity } from './entities/workspace.entity';

export type WorkspaceRole = 'owner' | 'editor' | 'viewer';
export interface WorkspaceView {
  id: string;
  name: string;
  ownerId: string;
  role: WorkspaceRole;
  createdAt: Date;
  updatedAt: Date;
}
export interface WorkspaceMemberView {
  userId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: WorkspaceRole;
}
export class WorkspaceRepository {
  constructor(readonly manager: EntityManager) {}
  async ownedCount(actor: string): Promise<number> {
    const rows = await this.manager.query<Array<{ total: number }>>(
      "SELECT count(*)::int AS total FROM workspaces WHERE owner_id=$1 AND state='active'",
      [actor],
    );
    return rows[0]?.total ?? 0;
  }
  list(actor: string): Promise<WorkspaceView[]> {
    return this.manager.query<WorkspaceView[]>(
      `SELECT w.id,w.name,w.owner_id AS "ownerId",w.created_at AS "createdAt",w.updated_at AS "updatedAt",
      CASE WHEN w.owner_id=$1 THEN 'owner' ELSE m.role END AS role
      FROM workspaces w LEFT JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=$1
      WHERE w.state='active' AND (w.owner_id=$1 OR m.user_id=$1) ORDER BY w.created_at,w.id LIMIT 100`,
      [actor],
    );
  }
  workspace(id: string, lock = false): Promise<WorkspaceEntity | null> {
    const query = this.manager
      .getRepository(WorkspaceEntity)
      .createQueryBuilder('workspace')
      .where('workspace.id=:id AND workspace.state=:state', { id, state: 'active' });
    if (lock) query.setLock('pessimistic_write');
    return query.getOne();
  }
  async role(workspace: WorkspaceEntity, actor: string): Promise<WorkspaceRole | null> {
    if (workspace.ownerId === actor) return 'owner';
    const rows = await this.manager.query<Array<{ role: 'editor' | 'viewer' }>>(
      'SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2',
      [workspace.id, actor],
    );
    return rows[0]?.role ?? null;
  }
  members(workspace: WorkspaceEntity): Promise<WorkspaceMemberView[]> {
    return this.manager.query<WorkspaceMemberView[]>(
      `SELECT u.id AS "userId",u.email,u.first_name AS "firstName",u.last_name AS "lastName",'owner' AS role
      FROM users u WHERE u.id=$2
      UNION ALL SELECT u.id,u.email,u.first_name,u.last_name,m.role FROM workspace_members m JOIN users u ON u.id=m.user_id
      WHERE m.workspace_id=$1 ORDER BY role,email`,
      [workspace.id, workspace.ownerId],
    );
  }
}
