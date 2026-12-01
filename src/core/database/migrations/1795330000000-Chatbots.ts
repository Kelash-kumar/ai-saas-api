import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Chatbots1795330000000 implements MigrationInterface {
  name = 'Chatbots1795330000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE chatbots (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL,
      name varchar(100) NOT NULL, model_key varchar(128) NOT NULL, settings jsonb NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'draft',
      created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL DEFAULT now(),
      CONSTRAINT fk_chatbots_workspace FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT ck_chatbots_name CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT ck_chatbots_status CHECK (status IN ('draft','live','paused','deleting')),
      CONSTRAINT ck_chatbots_settings CHECK (jsonb_typeof(settings) = 'object')
    )`);
    await runner.query(
      'CREATE INDEX ix_chatbots_workspace_created ON chatbots(workspace_id,created_at,id)',
    );
    await runner.query('GRANT SELECT,INSERT,UPDATE,DELETE ON chatbots TO ai_saas_workspace');
    await runner.query('ALTER TABLE chatbots ENABLE ROW LEVEL SECURITY');
    await runner.query('ALTER TABLE chatbots FORCE ROW LEVEL SECURITY');
    const scope = "nullif(current_setting('app.workspace_id',true),'')::uuid";
    const actor = "nullif(current_setting('app.workspace_actor',true),'')::uuid";
    const visible = `workspace_id=${scope} AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=chatbots.workspace_id AND w.state='active')`;
    const owned = `workspace_id=${scope} AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=chatbots.workspace_id AND w.owner_id=${actor} AND w.state='active')`;
    const editable = `workspace_id=${scope} AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=chatbots.workspace_id AND w.state='active' AND
      (w.owner_id=${actor} OR EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=${actor} AND m.role='editor')))`;
    await runner.query(
      `CREATE POLICY chatbot_read ON chatbots FOR SELECT TO ai_saas_workspace USING (${visible})`,
    );
    await runner.query(
      `CREATE POLICY chatbot_create ON chatbots FOR INSERT TO ai_saas_workspace WITH CHECK (${editable})`,
    );
    await runner.query(
      `CREATE POLICY chatbot_update ON chatbots FOR UPDATE TO ai_saas_workspace USING (${editable}) WITH CHECK (${editable})`,
    );
    await runner.query(
      `CREATE POLICY chatbot_delete ON chatbots FOR DELETE TO ai_saas_workspace USING (${owned})`,
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE chatbots');
  }
}
