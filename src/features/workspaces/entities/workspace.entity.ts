import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../common/persistence/base.entity';
import { UserEntity } from '../../users/entities/user.entity';

@Entity('workspaces')
@Index('ix_workspaces_owner', ['ownerId'])
@Check('ck_workspaces_name', 'length(btrim(name)) BETWEEN 1 AND 100')
@Check('ck_workspaces_state', "state IN ('active', 'deleting')")
export class WorkspaceEntity extends BaseEntity {
  @Column({ type: 'varchar', length: 100 }) name!: string;
  @Column({ name: 'owner_id', type: 'uuid' }) ownerId!: string;
  @Column({ type: 'varchar', length: 16, default: 'active' }) state!: 'active' | 'deleting';
  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'owner_id', foreignKeyConstraintName: 'fk_workspaces_owner' })
  owner?: UserEntity;
}
