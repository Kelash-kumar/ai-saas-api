import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { AiProviderId } from '../../../contracts/ai-providers';
@Entity('ai_models')
@Index('uq_ai_models_default', ['isDefault'], { unique: true, where: 'is_default = true' })
@Check(
  'ck_ai_model_provider',
  "provider IN ('openai','anthropic','google','deepseek','groq','mistral') AND key=provider||':'||provider_model",
)
@Check(
  'ck_ai_model_limits',
  'context_tokens>=128 AND maximum_output_tokens>=64 AND maximum_output_tokens<context_tokens',
)
@Check('ck_ai_model_default', 'NOT is_default OR enabled')
@Check('ck_ai_model_cost', "cost_tier IN ('economy','standard','premium')")
@Check(
  'ai_models_credit_rates_check',
  "jsonb_typeof(credit_rates)='object' AND credit_rates ?& ARRAY['input','output'] AND (credit_rates->>'input')::numeric BETWEEN 0 AND 1000000000 AND (credit_rates->>'output')::numeric BETWEEN 0 AND 1000000000 AND (credit_rates->>'input')::numeric=trunc((credit_rates->>'input')::numeric) AND (credit_rates->>'output')::numeric=trunc((credit_rates->>'output')::numeric)",
)
export class AiModelEntity {
  @Column({
    name: 'credit_rates',
    type: 'jsonb',
    default: { input: 1000, output: 4000 },
  })
  creditRates!: { input: number; output: number };
  @PrimaryColumn({ type: 'varchar', length: 128 }) key!: string;
  @Column({ type: 'varchar', length: 32 }) provider!: AiProviderId;
  @Column({ name: 'provider_model', type: 'varchar', length: 90 }) providerModel!: string;
  @Column({ type: 'varchar', length: 100 }) label!: string;
  @Column({ name: 'context_tokens', type: 'integer' }) contextTokens!: number;
  @Column({ name: 'maximum_output_tokens', type: 'integer' }) maximumOutputTokens!: number;
  @Column({ name: 'supports_temperature', type: 'boolean', default: false })
  supportsTemperature!: boolean;
  @Column({ name: 'cost_tier', type: 'varchar', length: 16, default: 'standard' }) costTier!:
    'economy' | 'standard' | 'premium';
  @Column({ type: 'boolean', default: false }) enabled!: boolean;
  @Column({ name: 'is_default', type: 'boolean', default: false }) isDefault!: boolean;
  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true }) verifiedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz', precision: 3 }) updatedAt!: Date;
}
