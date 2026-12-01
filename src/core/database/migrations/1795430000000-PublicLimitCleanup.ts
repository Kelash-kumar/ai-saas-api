import type { MigrationInterface, QueryRunner } from 'typeorm';
export class PublicLimitCleanup1795430000000 implements MigrationInterface {
  name = 'PublicLimitCleanup1795430000000';
  async up(r: QueryRunner): Promise<void> {
    await r.query('CREATE INDEX ix_public_chat_limits_expiry ON public_chat_limits(bucket_minute)');
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP INDEX ix_public_chat_limits_expiry');
  }
}
