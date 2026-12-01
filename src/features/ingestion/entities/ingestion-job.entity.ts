import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../common/persistence/base.entity';
import { KnowledgeSourceEntity } from '../../knowledge/entities/knowledge-source.entity';
import type { IngestionInput, JobStatus } from '../ingestion.constants';

@Entity('ingestion_jobs')
@Index('uq_ingestion_job_revision', ['sourceId', 'revision', 'operation'], { unique: true })
@Index('ix_ingestion_job_ready', ['availableAt', 'id'], { where: "status IN ('queued','retry')" })
@Index('ix_ingestion_job_lease', ['leaseUntil'], { where: "status IN ('running','uploading')" })
@Check('ck_ingestion_job_operation', "operation IN ('ingest','purge')")
@Check(
  'ck_ingestion_job_status',
  "status IN ('awaiting_upload','uploading','queued','running','retry','completed','failed','cancelled')",
)
@Check('ck_ingestion_job_attempts', 'attempts >= 0 AND revision >= 1')
@Check('ck_ingestion_job_input', "jsonb_typeof(input) = 'object'")
export class IngestionJobEntity extends BaseEntity {
  @Column({ name: 'source_id', type: 'uuid' }) sourceId!: string;
  @Column({ type: 'integer' }) revision!: number;
  @Column({ type: 'varchar', length: 16 }) operation!: 'ingest' | 'purge';
  @Column({ type: 'jsonb' }) input!: IngestionInput;
  @Column({ name: 'output_key', type: 'varchar', length: 1024, nullable: true }) outputKey!:
    string | null;
  @Column({ type: 'varchar', length: 24 }) status!: JobStatus;
  @Column({ type: 'integer', default: 0 }) attempts!: number;
  @Column({ name: 'available_at', type: 'timestamptz', default: () => 'now()' }) availableAt!: Date;
  @Column({ name: 'lease_until', type: 'timestamptz', nullable: true }) leaseUntil!: Date | null;
  @Column({ name: 'last_error', type: 'varchar', length: 60, nullable: true }) lastError!:
    string | null;
  @ManyToOne(() => KnowledgeSourceEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id', foreignKeyConstraintName: 'fk_ingestion_jobs_source' })
  source?: KnowledgeSourceEntity;
}
