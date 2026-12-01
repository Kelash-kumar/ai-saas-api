import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { WorkspaceEntity } from '../../workspaces/entities/workspace.entity';
import type { ChatbotSettings } from '../contracts/chatbot-settings';
import { AiModelEntity } from '../../ai-providers/entities/ai-model.entity';

@Entity('chatbots')
@Index('ix_chatbots_workspace_created', ['workspaceId', 'createdAt', 'id'])
@Check('ck_chatbots_name', 'length(btrim(name)) BETWEEN 1 AND 100')
@Check('ck_chatbots_status', "status IN ('draft','live','paused','deleting')")
@Check('ck_chatbots_settings', "jsonb_typeof(settings) = 'object'")
export class ChatbotEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'workspace_id', type: 'uuid' }) workspaceId!: string;
  @Column({ type: 'varchar', length: 100 }) name!: string;
  @Column({ name: 'model_key', type: 'varchar', length: 128 }) modelKey!: string;
  @Column({ type: 'jsonb' }) settings!: ChatbotSettings;
  @Column({ type: 'varchar', length: 16, default: 'draft' }) status!:
    'draft' | 'live' | 'paused' | 'deleting';
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz', precision: 3 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz', precision: 3 }) updatedAt!: Date;
  @ManyToOne(() => WorkspaceEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id', foreignKeyConstraintName: 'fk_chatbots_workspace' })
  workspace?: WorkspaceEntity;
  @ManyToOne(() => AiModelEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'model_key',
    referencedColumnName: 'key',
    foreignKeyConstraintName: 'fk_chatbots_model',
  })
  model?: AiModelEntity;
}
