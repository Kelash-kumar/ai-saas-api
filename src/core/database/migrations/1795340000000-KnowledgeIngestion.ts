import type { MigrationInterface, QueryRunner } from 'typeorm';

export class KnowledgeIngestion1795340000000 implements MigrationInterface {
  name = 'KnowledgeIngestion1795340000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE knowledge_sources (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), chatbot_id uuid NOT NULL, kind varchar(16) NOT NULL,
      name varchar(200) NOT NULL, config jsonb NOT NULL, revision integer NOT NULL DEFAULT 1,
      active_revision integer, state varchar(16) NOT NULL DEFAULT 'active',
      created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_knowledge_sources_bot FOREIGN KEY(chatbot_id) REFERENCES chatbots(id) ON DELETE RESTRICT,
      CONSTRAINT ck_knowledge_source_kind CHECK(kind IN ('pdf','text','website')),
      CONSTRAINT ck_knowledge_source_state CHECK(state IN ('active','deleting')),
      CONSTRAINT ck_knowledge_source_config CHECK(jsonb_typeof(config)='object'),
      CONSTRAINT ck_knowledge_source_revision CHECK(revision>=1 AND (active_revision IS NULL OR (active_revision>=1 AND active_revision<=revision)))
    )`);
    await runner.query(
      'CREATE INDEX ix_knowledge_sources_bot_created ON knowledge_sources(chatbot_id,created_at,id)',
    );
    await runner.query(`CREATE TABLE ingestion_jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_id uuid NOT NULL,revision integer NOT NULL,
      operation varchar(16) NOT NULL,input jsonb NOT NULL,output_key varchar(1024),status varchar(24) NOT NULL,
      attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now(),lease_until timestamptz,last_error varchar(60),
      created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_ingestion_jobs_source FOREIGN KEY(source_id) REFERENCES knowledge_sources(id) ON DELETE CASCADE,
      CONSTRAINT ck_ingestion_job_operation CHECK(operation IN ('ingest','purge')),
      CONSTRAINT ck_ingestion_job_status CHECK(status IN ('awaiting_upload','uploading','queued','running','retry','completed','failed','cancelled')),
      CONSTRAINT ck_ingestion_job_attempts CHECK(attempts>=0 AND revision>=1),
      CONSTRAINT ck_ingestion_job_input CHECK(jsonb_typeof(input)='object')
    )`);
    await runner.query(
      'CREATE UNIQUE INDEX uq_ingestion_job_revision ON ingestion_jobs(source_id,revision,operation)',
    );
    await runner.query(
      "CREATE INDEX ix_ingestion_job_ready ON ingestion_jobs(available_at,id) WHERE status IN ('queued','retry')",
    );
    await runner.query(
      "CREATE INDEX ix_ingestion_job_lease ON ingestion_jobs(lease_until) WHERE status IN ('running','uploading')",
    );
    await runner.query(`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ai_saas_ingestion') THEN
      CREATE ROLE ai_saas_ingestion NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
      END IF; END $$`);
    await runner.query('GRANT ai_saas_ingestion TO CURRENT_USER');
    await runner.query('GRANT USAGE ON SCHEMA public TO ai_saas_ingestion');
    await runner.query(
      'GRANT SELECT,INSERT,UPDATE,DELETE ON knowledge_sources,ingestion_jobs TO ai_saas_workspace',
    );
    await runner.query(
      'GRANT SELECT,UPDATE,DELETE ON knowledge_sources,ingestion_jobs,chatbots,workspaces TO ai_saas_ingestion',
    );
    const scope = "nullif(current_setting('app.workspace_id',true),'')::uuid";
    const actor = "nullif(current_setting('app.workspace_actor',true),'')::uuid";
    const visible = `EXISTS(SELECT 1 FROM chatbots b WHERE b.id=knowledge_sources.chatbot_id AND b.workspace_id=${scope})`;
    const editable = `EXISTS(SELECT 1 FROM chatbots b JOIN workspaces w ON w.id=b.workspace_id WHERE b.id=knowledge_sources.chatbot_id AND w.id=${scope} AND
      (w.owner_id=${actor} OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=${actor} AND m.role='editor')))`;
    for (const table of ['knowledge_sources', 'ingestion_jobs']) {
      await runner.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await runner.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    await runner.query(
      `CREATE POLICY source_read ON knowledge_sources FOR SELECT TO ai_saas_workspace USING(${visible})`,
    );
    await runner.query(
      `CREATE POLICY source_create ON knowledge_sources FOR INSERT TO ai_saas_workspace WITH CHECK(${editable})`,
    );
    await runner.query(
      `CREATE POLICY source_update ON knowledge_sources FOR UPDATE TO ai_saas_workspace USING(${editable}) WITH CHECK(${editable})`,
    );
    // Actual source deletion is performed by the fenced purge worker after storage cleanup.
    await runner.query(
      `CREATE POLICY job_read ON ingestion_jobs FOR SELECT TO ai_saas_workspace USING(EXISTS(SELECT 1 FROM knowledge_sources s WHERE s.id=ingestion_jobs.source_id))`,
    );
    const jobEdit = `EXISTS(SELECT 1 FROM knowledge_sources s JOIN chatbots b ON b.id=s.chatbot_id JOIN workspaces w ON w.id=b.workspace_id WHERE s.id=ingestion_jobs.source_id AND w.id=${scope} AND
      (w.owner_id=${actor} OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=${actor} AND m.role='editor')))`;
    await runner.query(
      `CREATE POLICY job_create ON ingestion_jobs FOR INSERT TO ai_saas_workspace WITH CHECK(${jobEdit})`,
    );
    await runner.query(
      `CREATE POLICY job_update ON ingestion_jobs FOR UPDATE TO ai_saas_workspace USING(${jobEdit}) WITH CHECK(${jobEdit})`,
    );
    const sourceScope = "nullif(current_setting('app.ingestion_source',true),'')::uuid";
    const botScope = "nullif(current_setting('app.ingestion_bot',true),'')::uuid";
    const workspaceScope = "nullif(current_setting('app.ingestion_workspace',true),'')::uuid";
    await runner.query(
      `CREATE POLICY worker_sources ON knowledge_sources FOR ALL TO ai_saas_ingestion USING(id=${sourceScope}) WITH CHECK(id=${sourceScope})`,
    );
    await runner.query(
      'CREATE POLICY worker_jobs ON ingestion_jobs FOR ALL TO ai_saas_ingestion USING(true) WITH CHECK(true)',
    );
    await runner.query(
      `CREATE POLICY worker_bots ON chatbots FOR ALL TO ai_saas_ingestion USING(id=${botScope}) WITH CHECK(id=${botScope})`,
    );
    await runner.query(
      `CREATE POLICY worker_workspaces ON workspaces FOR ALL TO ai_saas_ingestion USING(id=${workspaceScope}) WITH CHECK(id=${workspaceScope})`,
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP POLICY worker_bots ON chatbots');
    await runner.query('DROP POLICY worker_workspaces ON workspaces');
    await runner.query('DROP TABLE ingestion_jobs,knowledge_sources');
  }
}
