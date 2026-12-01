import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Workspaces1795320000000 implements MigrationInterface {
  name = 'Workspaces1795320000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE workspaces (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name varchar(100) NOT NULL,
      owner_id uuid NOT NULL, state varchar(16) NOT NULL DEFAULT 'active',
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_workspaces_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT,
      CONSTRAINT ck_workspaces_name CHECK (length(btrim(name)) BETWEEN 1 AND 100),
      CONSTRAINT ck_workspaces_state CHECK (state IN ('active','deleting'))
    )`);
    await runner.query('CREATE INDEX ix_workspaces_owner ON workspaces(owner_id)');
    await runner.query(`CREATE TABLE workspace_members (
      workspace_id uuid NOT NULL, user_id uuid NOT NULL, role varchar(16) NOT NULL,
      PRIMARY KEY (workspace_id,user_id),
      CONSTRAINT fk_workspace_members_workspace FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      CONSTRAINT fk_workspace_members_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT ck_workspace_member_role CHECK (role IN ('editor','viewer'))
    )`);
    await runner.query(
      'CREATE INDEX ix_workspace_members_user ON workspace_members(user_id,workspace_id)',
    );
    // A NOLOGIN role forces row policies even when the local connection is a superuser.
    await runner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ai_saas_workspace') THEN
        CREATE ROLE ai_saas_workspace NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
      END IF;
    END $$`);
    await runner.query('GRANT ai_saas_workspace TO CURRENT_USER');
    await runner.query('GRANT USAGE ON SCHEMA public TO ai_saas_workspace');
    await runner.query(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON workspaces, workspace_members TO ai_saas_workspace',
    );
    await runner.query(
      'GRANT SELECT (id,email,first_name,last_name,email_verified_at,status,deleted_at) ON users TO ai_saas_workspace',
    );
    const actor = "nullif(current_setting('app.workspace_actor',true),'')::uuid";
    const scope = "nullif(current_setting('app.workspace_id',true),'')::uuid";
    for (const table of ['workspaces', 'workspace_members']) {
      await runner.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await runner.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    await runner.query(`CREATE POLICY workspace_read ON workspaces FOR SELECT TO ai_saas_workspace USING (
      (${scope} IS NULL OR id=${scope}) AND
      (owner_id=${actor} OR EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=id AND m.user_id=${actor})))`);
    await runner.query(
      `CREATE POLICY workspace_create ON workspaces FOR INSERT TO ai_saas_workspace WITH CHECK (id=${scope} AND owner_id=${actor})`,
    );
    await runner.query(
      `CREATE POLICY workspace_update ON workspaces FOR UPDATE TO ai_saas_workspace USING (id=${scope} AND owner_id=${actor}) WITH CHECK (id=${scope})`,
    );
    await runner.query(
      `CREATE POLICY workspace_delete ON workspaces FOR DELETE TO ai_saas_workspace USING (id=${scope} AND owner_id=${actor})`,
    );
    // Member SELECT does not reference workspaces, avoiding recursive RLS policies.
    await runner.query(`CREATE POLICY member_read ON workspace_members FOR SELECT TO ai_saas_workspace USING (
      (user_id=${actor} AND (${scope} IS NULL OR workspace_id=${scope})) OR
      (workspace_id=${scope} AND current_setting('app.workspace_role',true) IN ('owner','editor','viewer')))`);
    const owned = `workspace_id=${scope} AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=workspace_id AND w.owner_id=${actor})`;
    await runner.query(
      `CREATE POLICY member_create ON workspace_members FOR INSERT TO ai_saas_workspace WITH CHECK (${owned})`,
    );
    await runner.query(
      `CREATE POLICY member_update ON workspace_members FOR UPDATE TO ai_saas_workspace USING (${owned}) WITH CHECK (${owned})`,
    );
    await runner.query(
      `CREATE POLICY member_delete ON workspace_members FOR DELETE TO ai_saas_workspace USING (${owned})`,
    );
    await this.protectOwners(runner);
  }
  private async protectOwners(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE FUNCTION prevent_workspace_owner_deactivation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF (NEW.status <> 'active' OR NEW.deleted_at IS NOT NULL) AND
          EXISTS (SELECT 1 FROM workspaces WHERE owner_id=NEW.id) THEN
          RAISE EXCEPTION 'Transfer or delete owned workspaces first' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END $$`);
    await runner.query(`CREATE TRIGGER protect_workspace_owner BEFORE UPDATE OF status,deleted_at ON users
      FOR EACH ROW EXECUTE FUNCTION prevent_workspace_owner_deactivation()`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TRIGGER IF EXISTS protect_workspace_owner ON users');
    await runner.query('DROP FUNCTION IF EXISTS prevent_workspace_owner_deactivation()');
    await runner.query('DROP TABLE workspace_members, workspaces');
    // The cluster-wide NOLOGIN role may be used by other databases; do not drop it here.
  }
}
