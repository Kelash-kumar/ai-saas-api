import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { KnowledgeSourceEntity } from './knowledge-source.entity';

@Entity('knowledge_chunks')
@Index('ix_knowledge_chunks_search', { synchronize: false })
@Index('ix_knowledge_chunks_search_english', { synchronize: false })
@Check('ck_knowledge_chunk_position', 'revision >= 1 AND ordinal >= 0 AND page >= 1')
@Check('ck_knowledge_chunk_content', 'length(btrim(content)) > 0 AND octet_length(content) <= 2000')
@Check(
  'ck_knowledge_chunk_vector',
  "array_ndims(embedding)=1 AND cardinality(embedding)=1536 AND array_position(embedding,NULL) IS NULL AND NOT (embedding && ARRAY['NaN','Infinity','-Infinity']::real[])",
)
export class KnowledgeChunkEntity {
  @PrimaryColumn({
    name: 'source_id',
    type: 'uuid',
    primaryKeyConstraintName: 'PK_knowledge_chunks',
  })
  sourceId!: string;
  @PrimaryColumn({ type: 'integer', primaryKeyConstraintName: 'PK_knowledge_chunks' })
  revision!: number;
  @PrimaryColumn({ type: 'integer', primaryKeyConstraintName: 'PK_knowledge_chunks' })
  ordinal!: number;
  @Column({ type: 'integer' }) page!: number;
  @Column({ type: 'text' }) content!: string;
  @Column({ type: 'real', array: true }) embedding!: number[];
  @ManyToOne(() => KnowledgeSourceEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id', foreignKeyConstraintName: 'fk_knowledge_chunks_source' })
  source?: KnowledgeSourceEntity;
}
