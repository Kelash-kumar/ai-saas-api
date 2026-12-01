import type { MigrationInterface, QueryRunner } from 'typeorm';
export class MultipleAiProviders1795380000000 implements MigrationInterface {
  name = 'MultipleAiProviders1795380000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query('ALTER TABLE ai_models DROP CONSTRAINT ck_ai_model_provider');
    await runner.query(
      "ALTER TABLE ai_models ADD CONSTRAINT ck_ai_model_provider CHECK(provider IN ('openai','anthropic','google','deepseek','groq','mistral') AND key=provider||':'||provider_model)",
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('ALTER TABLE ai_models DROP CONSTRAINT ck_ai_model_provider');
    await runner.query(
      "ALTER TABLE ai_models ADD CONSTRAINT ck_ai_model_provider CHECK(provider='openai' AND key=provider||':'||provider_model)",
    );
  }
}
