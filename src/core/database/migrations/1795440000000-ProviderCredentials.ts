import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ProviderCredentials1795440000000 implements MigrationInterface {
  name = 'ProviderCredentials1795440000000';
  async up(r: QueryRunner): Promise<void> {
    await r.query(
      `CREATE TABLE ai_provider_credentials(provider varchar(16) PRIMARY KEY CHECK(provider IN ('openai','anthropic','google','deepseek','groq','mistral')),encrypted_key text CHECK(octet_length(encrypted_key)<=2048),enabled boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1 CHECK(version>0),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_by uuid REFERENCES users(id) ON DELETE SET NULL)`,
    );
    for (const role of ['ai_saas_provider', 'ai_saas_provider_admin']) {
      await r.query(
        `DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${role}') THEN CREATE ROLE ${role} NOLOGIN NOINHERIT NOBYPASSRLS; END IF; END $$`,
      );
      await r.query(`GRANT ${role} TO CURRENT_USER`);
    }
    await r.query('ALTER TABLE ai_provider_credentials ENABLE ROW LEVEL SECURITY');
    await r.query('ALTER TABLE ai_provider_credentials FORCE ROW LEVEL SECURITY');
    await r.query('GRANT SELECT ON ai_provider_credentials TO ai_saas_provider');
    await r.query(
      'GRANT SELECT,INSERT,UPDATE ON ai_provider_credentials TO ai_saas_provider_admin',
    );
    await r.query(
      'CREATE POLICY provider_runtime_read ON ai_provider_credentials FOR SELECT TO ai_saas_provider USING(true)',
    );
    await r.query(
      'CREATE POLICY provider_operator ON ai_provider_credentials TO ai_saas_provider_admin USING(true) WITH CHECK(true)',
    );
    await r.query(
      `INSERT INTO permissions(resource,action) VALUES('ai_providers','manage') ON CONFLICT DO NOTHING`,
    );
    await r.query(
      `INSERT INTO user_permissions(user_id,permission_id) SELECT DISTINCT a.user_id,n.id FROM user_permissions a JOIN permissions p ON p.id=a.permission_id CROSS JOIN permissions n WHERE p.name='admin.access' AND n.name='ai_providers.manage' AND EXISTS(SELECT 1 FROM user_permissions g JOIN permissions gp ON gp.id=g.permission_id WHERE g.user_id=a.user_id AND gp.name='permissions.assign') ON CONFLICT DO NOTHING`,
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TABLE ai_provider_credentials');
    await r.query("DELETE FROM permissions WHERE resource='ai_providers'");
  }
}
