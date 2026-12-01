import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../common/persistence/base.entity';
import { ChatbotEntity } from '../../chatbots/entities/chatbot.entity';
import type { WebsiteConfig } from '../../../contracts/website';

@Entity('knowledge_sources')
@Index('ix_knowledge_sources_bot_created', ['chatbotId', 'createdAt', 'id'])
@Check('ck_knowledge_source_kind', "kind IN ('pdf','text','website')")
@Check('ck_knowledge_source_state', "state IN ('active','deleting')")
@Check(
  'ck_knowledge_source_revision',
  'revision >= 1 AND (active_revision IS NULL OR (active_revision >= 1 AND active_revision <= revision))',
)
@Check('ck_knowledge_source_config', "jsonb_typeof(config) = 'object'")
export class KnowledgeSourceEntity extends BaseEntity {
  @Column({ name: 'chatbot_id', type: 'uuid' }) chatbotId!: string;
  @Column({ type: 'varchar', length: 16 }) kind!: 'pdf' | 'text' | 'website';
  @Column({ type: 'varchar', length: 200 }) name!: string;
  @Column({ type: 'jsonb' }) config!: {
    objectKey: string;
    website?: WebsiteConfig;
  };
  @Column({ type: 'integer', default: 1 }) revision!: number;
  @Column({ name: 'active_revision', type: 'integer', nullable: true }) activeRevision!:
    number | null;
  @Column({ type: 'varchar', length: 16, default: 'active' }) state!: 'active' | 'deleting';
  @ManyToOne(() => ChatbotEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'chatbot_id', foreignKeyConstraintName: 'fk_knowledge_sources_bot' })
  chatbot?: ChatbotEntity;
}
