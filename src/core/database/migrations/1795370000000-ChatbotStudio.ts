import type { MigrationInterface, QueryRunner } from 'typeorm';
export class ChatbotStudio1795370000000 implements MigrationInterface {
  name = 'ChatbotStudio1795370000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query('SELECT pg_advisory_xact_lock(23002,1)');
    await runner.query(`CREATE TABLE ai_models (
   key varchar(128) PRIMARY KEY,provider varchar(32) NOT NULL,provider_model varchar(90) NOT NULL,label varchar(100) NOT NULL,
   context_tokens integer NOT NULL,maximum_output_tokens integer NOT NULL,supports_temperature boolean NOT NULL DEFAULT false,
   cost_tier varchar(16) NOT NULL DEFAULT 'standard',enabled boolean NOT NULL DEFAULT false,is_default boolean NOT NULL DEFAULT false,verified_at timestamptz,
   created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz(3) NOT NULL DEFAULT now(),
   CONSTRAINT ck_ai_model_provider CHECK(provider='openai' AND key=provider||':'||provider_model),
   CONSTRAINT ck_ai_model_limits CHECK(context_tokens>=128 AND maximum_output_tokens>=64 AND maximum_output_tokens<context_tokens),
   CONSTRAINT ck_ai_model_default CHECK(NOT is_default OR enabled),CONSTRAINT ck_ai_model_cost CHECK(cost_tier IN ('economy','standard','premium'))
  )`);
    await runner.query(
      'CREATE UNIQUE INDEX uq_ai_models_default ON ai_models(is_default) WHERE is_default=true',
    );
    await runner.query(`INSERT INTO ai_models(key,provider,provider_model,label,context_tokens,maximum_output_tokens,cost_tier,enabled,is_default)
   VALUES ('openai:gpt-5.4-mini-2026-03-17','openai','gpt-5.4-mini-2026-03-17','GPT-5.4 mini',400000,128000,'economy',true,true)`);
    await runner.query('GRANT SELECT ON ai_models TO ai_saas_workspace');
    await runner.query(
      'ALTER TABLE chatbots ADD CONSTRAINT fk_chatbots_model FOREIGN KEY(model_key) REFERENCES ai_models(key) ON DELETE RESTRICT',
    );
    await runner.query(`CREATE TABLE chatbot_avatars (
   id uuid PRIMARY KEY DEFAULT gen_random_uuid(),chatbot_id uuid NOT NULL,content bytea NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
   CONSTRAINT fk_chatbot_avatar_bot FOREIGN KEY(chatbot_id) REFERENCES chatbots(id) ON DELETE CASCADE,
   CONSTRAINT ck_chatbot_avatar_size CHECK(octet_length(content) BETWEEN 1 AND 131072)
  )`);
    await runner.query(
      'CREATE INDEX ix_chatbot_avatars_bot_created ON chatbot_avatars(chatbot_id,created_at)',
    );
    await runner.query('ALTER TABLE chatbot_avatars ENABLE ROW LEVEL SECURITY');
    await runner.query('ALTER TABLE chatbot_avatars FORCE ROW LEVEL SECURITY');
    await runner.query('GRANT SELECT,INSERT ON chatbot_avatars TO ai_saas_workspace');
    const visible =
      "EXISTS(SELECT 1 FROM chatbots b WHERE b.id=chatbot_avatars.chatbot_id AND b.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid)";
    await runner.query(
      `CREATE POLICY avatar_read ON chatbot_avatars FOR SELECT TO ai_saas_workspace USING(${visible})`,
    );
    await runner.query(
      `CREATE POLICY avatar_create ON chatbot_avatars FOR INSERT TO ai_saas_workspace WITH CHECK(${visible} AND current_setting('app.workspace_role',true) IN ('owner','editor') AND EXISTS(SELECT 1 FROM chatbots b JOIN workspaces w ON w.id=b.workspace_id WHERE b.id=chatbot_avatars.chatbot_id AND (w.owner_id=nullif(current_setting('app.workspace_actor',true),'')::uuid OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=nullif(current_setting('app.workspace_actor',true),'')::uuid AND m.role='editor'))))`,
    );
    await runner.query(
      `UPDATE chatbots SET settings='{"schemaVersion":2,"identity":{"displayName":"","avatarId":null},"behavior":{"tone":"friendly","showCitations":true,"temperature":null},"widget":{"subtitle":"AI assistant","launcherLabel":"Chat with us","inputPlaceholder":"Type your message…","offlineMessage":"This assistant is currently unavailable. Please try again later.","errorMessage":"Something went wrong. Please try again.","disclosure":"You are chatting with an AI assistant.","locale":"en","position":"right","offsetX":16,"offsetY":16,"size":"comfortable","radius":"rounded","suggestedQuestions":[]}}'::jsonb||settings,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond')`,
    );
    await runner.query(
      `INSERT INTO permissions(resource,action) VALUES ('ai_models','read'),('ai_models','manage') ON CONFLICT DO NOTHING`,
    );
    // Bootstrap operators already hold both sensitive grants directly; tenant roles gain no authority.
    await runner.query(`INSERT INTO user_permissions(user_id,permission_id) SELECT DISTINCT a.user_id,n.id FROM user_permissions a JOIN permissions p ON p.id=a.permission_id CROSS JOIN permissions n
   WHERE p.name='admin.access' AND n.resource='ai_models' AND EXISTS(SELECT 1 FROM user_permissions g JOIN permissions gp ON gp.id=g.permission_id WHERE g.user_id=a.user_id AND gp.name='permissions.assign') ON CONFLICT DO NOTHING`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE chatbot_avatars');
    await runner.query('ALTER TABLE chatbots DROP CONSTRAINT fk_chatbots_model');
    await runner.query('DROP TABLE ai_models');
    await runner.query(
      "UPDATE chatbots SET settings=settings-'schemaVersion'-'identity'-'behavior'-'widget'",
    );
    await runner.query("DELETE FROM permissions WHERE resource='ai_models'");
  }
}
