import type { MigrationInterface, QueryRunner } from 'typeorm';
export class Conversations1795400000000 implements MigrationInterface {
  name = 'Conversations1795400000000';
  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE TABLE conversations (
      id uuid PRIMARY KEY, chatbot_id uuid NOT NULL REFERENCES chatbots(id) ON DELETE CASCADE,
      channel varchar(16) NOT NULL CHECK(channel IN ('playground','public')),
      actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query(
      'CREATE INDEX ix_conversations_bot_recent ON conversations(chatbot_id,updated_at DESC,id)',
    );
    await r.query(`CREATE TABLE conversation_messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      request_id uuid NOT NULL, turn integer NOT NULL CHECK(turn BETWEEN 1 AND 1000),
      role varchar(16) NOT NULL CHECK(role IN ('user','assistant')),
      content text NOT NULL DEFAULT '' CHECK(octet_length(content)<=65536),
      state varchar(16) NOT NULL CHECK(state IN ('pending','generating','cancelling','completed','cancelled','failed','interrupted')),
      citations jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(citations)='array' AND jsonb_array_length(citations)<=20),
      model_key varchar(128), usage_operation_id uuid REFERENCES usage_operations(id) ON DELETE RESTRICT,
      error_code varchar(64), lease_until timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(conversation_id,request_id,role), UNIQUE(conversation_id,turn,role),
      CHECK((role='assistant') OR (state='completed' AND lease_until IS NULL AND model_key IS NULL AND usage_operation_id IS NULL))
    )`);
    await r.query(
      "CREATE UNIQUE INDEX ux_conversation_active_generation ON conversation_messages(conversation_id) WHERE role='assistant' AND state IN ('pending','generating','cancelling')",
    );
    await r.query(
      'CREATE INDEX ix_conversation_messages_turn ON conversation_messages(conversation_id,turn,id)',
    );
    const scope = "nullif(current_setting('app.workspace_id',true),'')::uuid";
    const actor = "nullif(current_setting('app.workspace_actor',true),'')::uuid";
    const bot = `EXISTS(SELECT 1 FROM chatbots b WHERE b.id=conversations.chatbot_id AND b.workspace_id=${scope})`;
    const edit = `EXISTS(SELECT 1 FROM chatbots b JOIN workspaces w ON w.id=b.workspace_id WHERE b.id=conversations.chatbot_id AND w.id=${scope} AND w.state='active' AND (w.owner_id=${actor} OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=${actor} AND m.role='editor')))`;
    for (const table of ['conversations', 'conversation_messages']) {
      await r.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await r.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await r.query(`GRANT SELECT,INSERT,UPDATE ON ${table} TO ai_saas_workspace`);
    }
    await r.query(
      `CREATE POLICY conversation_read ON conversations FOR SELECT TO ai_saas_workspace USING(${bot})`,
    );
    await r.query(
      `CREATE POLICY conversation_create ON conversations FOR INSERT TO ai_saas_workspace WITH CHECK(${edit} AND channel='playground' AND actor_id=${actor})`,
    );
    await r.query(
      `CREATE POLICY conversation_update ON conversations FOR UPDATE TO ai_saas_workspace USING(${edit} AND channel='playground') WITH CHECK(${edit} AND channel='playground')`,
    );
    const visible =
      'EXISTS(SELECT 1 FROM conversations c WHERE c.id=conversation_messages.conversation_id)';
    const writable = `EXISTS(SELECT 1 FROM conversations c JOIN chatbots b ON b.id=c.chatbot_id JOIN workspaces w ON w.id=b.workspace_id WHERE c.id=conversation_messages.conversation_id AND c.channel='playground' AND w.id=${scope} AND (w.owner_id=${actor} OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=${actor} AND m.role='editor')))`;
    await r.query(
      `CREATE POLICY message_read ON conversation_messages FOR SELECT TO ai_saas_workspace USING(${visible})`,
    );
    await r.query(
      `CREATE POLICY message_create ON conversation_messages FOR INSERT TO ai_saas_workspace WITH CHECK(${writable})`,
    );
    await r.query(
      `CREATE POLICY message_update ON conversation_messages FOR UPDATE TO ai_saas_workspace USING(${writable}) WITH CHECK(${writable})`,
    );
    await r.query(
      "DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ai_saas_chat') THEN CREATE ROLE ai_saas_chat NOLOGIN NOINHERIT NOBYPASSRLS; END IF; END $$",
    );
    await r.query('GRANT ai_saas_chat TO CURRENT_USER');
    await r.query('GRANT SELECT ON chatbots TO ai_saas_chat');
    const chatScope = "nullif(current_setting('app.chat_workspace',true),'')::uuid";
    const chatBot = "nullif(current_setting('app.chat_bot',true),'')::uuid";
    await r.query(
      `CREATE POLICY chat_parent_read ON chatbots FOR SELECT TO ai_saas_chat USING(workspace_id=${chatScope} AND id=${chatBot})`,
    );
    await r.query('GRANT SELECT,UPDATE ON conversations,conversation_messages TO ai_saas_chat');
    await r.query(
      `CREATE POLICY chat_runtime_conversation ON conversations TO ai_saas_chat USING(chatbot_id=${chatBot} AND EXISTS(SELECT 1 FROM chatbots b WHERE b.id=chatbot_id)) WITH CHECK(chatbot_id=${chatBot} AND EXISTS(SELECT 1 FROM chatbots b WHERE b.id=chatbot_id))`,
    );
    await r.query(
      `CREATE POLICY chat_runtime_message ON conversation_messages TO ai_saas_chat USING(EXISTS(SELECT 1 FROM conversations c WHERE c.id=conversation_id)) WITH CHECK(EXISTS(SELECT 1 FROM conversations c WHERE c.id=conversation_id))`,
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TABLE conversation_messages');
    await r.query('DROP TABLE conversations');
    await r.query('DROP POLICY chat_parent_read ON chatbots');
    await r.query('REVOKE SELECT ON chatbots FROM ai_saas_chat');
  }
}
