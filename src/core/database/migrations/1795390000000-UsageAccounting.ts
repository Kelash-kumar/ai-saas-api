import type { MigrationInterface, QueryRunner } from 'typeorm';
import { pilotAllowance, usageDefaults } from '../../../contracts/usage-v1';

export class UsageAccounting1795390000000 implements MigrationInterface {
  name = 'UsageAccounting1795390000000';
  async up(r: QueryRunner): Promise<void> {
    await r.query(
      `DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ai_saas_usage') THEN CREATE ROLE ai_saas_usage NOLOGIN NOINHERIT NOBYPASSRLS; END IF; END $$`,
    );
    await r.query('GRANT ai_saas_usage TO CURRENT_USER');
    await r.query(`CREATE TABLE workspace_usage_policies (
      workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
      monthly_allowance bigint NOT NULL DEFAULT ${pilotAllowance} CHECK(monthly_allowance BETWEEN 0 AND 1000000000000),
      monthly_cap bigint CHECK(monthly_cap BETWEEN 0 AND 1000000000000),
      controls jsonb NOT NULL DEFAULT '${JSON.stringify(usageDefaults)}'::jsonb,
      version integer NOT NULL DEFAULT 0 CHECK(version>=0)
    )`);
    await r.query(`CREATE TABLE bot_usage_limits (
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      chatbot_id uuid PRIMARY KEY REFERENCES chatbots(id) ON DELETE CASCADE,
      monthly_cap bigint CHECK(monthly_cap BETWEEN 0 AND 1000000000000),
      version integer NOT NULL DEFAULT 0 CHECK(version>=0)
    )`);
    await r.query(`CREATE TABLE usage_periods (
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
      period date NOT NULL, scope_key varchar(64) NOT NULL,
      spent_units bigint NOT NULL DEFAULT 0 CHECK(spent_units BETWEEN 0 AND 1000000000000),
      held_units bigint NOT NULL DEFAULT 0 CHECK(held_units BETWEEN 0 AND 1000000000000),
      PRIMARY KEY(workspace_id,period,scope_key)
    )`);
    await r.query(`CREATE TABLE usage_operations (
      id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
      chatbot_id uuid NOT NULL, operation_key varchar(200) NOT NULL, attempt integer NOT NULL CHECK(attempt>0),
      fingerprint char(64) NOT NULL, kind varchar(32) NOT NULL CHECK(kind IN ('knowledge_embedding','search_embedding','chat_generation')),
      model_key varchar(128) NOT NULL, period date NOT NULL, price jsonb NOT NULL, budget jsonb NOT NULL,
      reserved_units bigint NOT NULL CHECK(reserved_units BETWEEN 0 AND 1000000000000),
      charged_units bigint CHECK(charged_units BETWEEN 0 AND reserved_units),
      input_tokens bigint CHECK(input_tokens>=0), output_tokens bigint CHECK(output_tokens>=0),
      state varchar(16) NOT NULL CHECK(state IN ('reserved','dispatched','settled','released','uncertain')),
      lease_until timestamptz, result_key varchar(200), provider_request_id varchar(160), visitor_hash char(64), resolution jsonb,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(workspace_id,operation_key,attempt)
    )`);
    await r.query(
      "CREATE UNIQUE INDEX ux_usage_operation_active ON usage_operations(workspace_id,operation_key) WHERE state<>'released'",
    );
    await r.query(
      'CREATE INDEX ix_usage_operations_recent ON usage_operations(workspace_id,created_at DESC,id)',
    );
    await r.query(
      "CREATE INDEX ix_usage_operations_uncertain ON usage_operations(workspace_id,created_at,id) WHERE state='uncertain'",
    );
    await r.query(
      "CREATE INDEX ix_usage_operations_leases ON usage_operations(workspace_id,lease_until) WHERE state IN ('reserved','dispatched')",
    );
    await r.query(`CREATE TABLE usage_rate_buckets (
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, scope_key varchar(128) NOT NULL,
      window_start timestamptz NOT NULL, hits integer NOT NULL CHECK(hits>0),
      PRIMARY KEY(workspace_id,scope_key,window_start)
    )`);
    const scope = "nullif(current_setting('app.usage_workspace',true),'')::uuid";
    for (const table of [
      'workspace_usage_policies',
      'bot_usage_limits',
      'usage_periods',
      'usage_operations',
      'usage_rate_buckets',
    ]) {
      await r.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await r.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await r.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ${table} TO ai_saas_usage`);
      await r.query(
        `CREATE POLICY usage_scope ON ${table} TO ai_saas_usage USING(workspace_id=${scope}) WITH CHECK(workspace_id=${scope})`,
      );
    }
    for (const table of ['workspaces', 'chatbots']) {
      await r.query(`GRANT SELECT ON ${table} TO ai_saas_usage`);
      await r.query(
        `CREATE POLICY usage_parent_read ON ${table} FOR SELECT TO ai_saas_usage USING(${table === 'workspaces' ? 'id' : 'workspace_id'}=${scope})`,
      );
    }
    await r.query('GRANT SELECT ON usage_operations,usage_periods TO ai_saas_workspace');
    for (const table of ['usage_operations', 'usage_periods'])
      await r.query(
        `CREATE POLICY usage_member_read ON ${table} FOR SELECT TO ai_saas_workspace USING(workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND EXISTS(SELECT 1 FROM workspaces w WHERE w.id=${table}.workspace_id AND w.state='active'))`,
      );
    await r.query(
      `ALTER TABLE ai_models ADD COLUMN credit_rates jsonb NOT NULL DEFAULT '{"input":1000,"output":4000}'::jsonb CHECK(jsonb_typeof(credit_rates)='object' AND credit_rates ?& ARRAY['input','output'] AND (credit_rates->>'input')::numeric BETWEEN 0 AND 1000000000 AND (credit_rates->>'output')::numeric BETWEEN 0 AND 1000000000 AND (credit_rates->>'input')::numeric=trunc((credit_rates->>'input')::numeric) AND (credit_rates->>'output')::numeric=trunc((credit_rates->>'output')::numeric))`,
    );
    await r.query('SELECT pg_advisory_xact_lock(23002,1)');
    await r.query(
      "INSERT INTO permissions(resource,action) VALUES('usage','manage') ON CONFLICT DO NOTHING",
    );
    await r.query(
      `INSERT INTO user_permissions(user_id,permission_id) SELECT DISTINCT a.user_id,n.id FROM user_permissions a JOIN permissions p ON p.id=a.permission_id CROSS JOIN permissions n WHERE p.name='admin.access' AND n.name='usage.manage' AND EXISTS(SELECT 1 FROM user_permissions g JOIN permissions gp ON gp.id=g.permission_id WHERE g.user_id=a.user_id AND gp.name='permissions.assign') ON CONFLICT DO NOTHING`,
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query("DELETE FROM permissions WHERE name='usage.manage'");
    await r.query('ALTER TABLE ai_models DROP COLUMN credit_rates');
    for (const table of ['chatbots', 'workspaces']) {
      await r.query(`DROP POLICY usage_parent_read ON ${table}`);
      await r.query(`REVOKE SELECT ON ${table} FROM ai_saas_usage`);
    }
    for (const table of [
      'usage_rate_buckets',
      'usage_operations',
      'usage_periods',
      'bot_usage_limits',
      'workspace_usage_policies',
    ])
      await r.query(`DROP TABLE ${table}`);
  }
}
