import type { MigrationInterface, QueryRunner } from 'typeorm';
export class PublicChat1795420000000 implements MigrationInterface {
  name = 'PublicChat1795420000000';
  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE TABLE chatbot_publications(
      chatbot_id uuid PRIMARY KEY REFERENCES chatbots(id) ON DELETE CASCADE,
      version integer NOT NULL DEFAULT 1 CHECK(version>0),
      enabled boolean NOT NULL DEFAULT false,
      origins jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(origins)='array' AND jsonb_array_length(origins)<=20),
      knowledge jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(knowledge)='object'),
      published_at timestamptz
    )`);
    await r.query('ALTER TABLE chatbot_publications ENABLE ROW LEVEL SECURITY');
    await r.query('ALTER TABLE chatbot_publications FORCE ROW LEVEL SECURITY');
    await r.query('GRANT SELECT,INSERT,UPDATE ON chatbot_publications TO ai_saas_workspace');
    await r.query(
      `CREATE POLICY publication_workspace ON chatbot_publications FOR SELECT TO ai_saas_workspace USING(EXISTS(SELECT 1 FROM chatbots b WHERE b.id=chatbot_id))`,
    );
    const owner =
      "EXISTS(SELECT 1 FROM chatbots b JOIN workspaces w ON w.id=b.workspace_id WHERE b.id=chatbot_id AND w.owner_id=nullif(current_setting('app.workspace_actor',true),'')::uuid AND w.state='active')";
    await r.query(
      `CREATE POLICY publication_insert ON chatbot_publications FOR INSERT TO ai_saas_workspace WITH CHECK(${owner})`,
    );
    await r.query(
      `CREATE POLICY publication_update ON chatbot_publications FOR UPDATE TO ai_saas_workspace USING(${owner}) WITH CHECK(${owner})`,
    );
    await r.query('ALTER TABLE conversations ADD COLUMN visitor_hash char(64)');
    await r.query(
      `ALTER TABLE conversations ADD CONSTRAINT conversation_visitor CHECK((channel='playground' AND visitor_hash IS NULL) OR (channel='public' AND actor_id IS NULL AND visitor_hash IS NOT NULL))`,
    );
    await r.query(
      `CREATE TABLE public_chat_limits(key char(64) PRIMARY KEY, bucket_minute bigint NOT NULL, hits integer NOT NULL CHECK(hits>0))`,
    );
    await r.query(
      `DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ai_saas_visitor') THEN CREATE ROLE ai_saas_visitor NOLOGIN NOINHERIT NOBYPASSRLS; END IF; END $$`,
    );
    await r.query('GRANT ai_saas_visitor TO CURRENT_USER');
    const bid = "nullif(current_setting('app.visitor_bot',true),'')::uuid";
    const cid = "nullif(current_setting('app.visitor_conversation',true),'')::uuid";
    const hash = "current_setting('app.visitor_hash',true)";
    await r.query(
      'GRANT SELECT ON chatbots,ai_models,knowledge_sources,knowledge_chunks,ingestion_jobs,website_pages TO ai_saas_visitor',
    );
    await r.query(
      `CREATE POLICY visitor_bot ON chatbots FOR SELECT TO ai_saas_visitor USING(id=${bid} AND status='live')`,
    );
    await r.query(
      'GRANT SELECT,INSERT,UPDATE ON conversations,conversation_messages TO ai_saas_visitor',
    );
    await r.query(
      `CREATE POLICY visitor_conversation ON conversations TO ai_saas_visitor USING(id=${cid} AND chatbot_id=${bid} AND channel='public' AND visitor_hash=${hash}) WITH CHECK(id=${cid} AND chatbot_id=${bid} AND channel='public' AND actor_id IS NULL AND visitor_hash=${hash})`,
    );
    await r.query(
      `CREATE POLICY visitor_message ON conversation_messages TO ai_saas_visitor USING(EXISTS(SELECT 1 FROM conversations c WHERE c.id=conversation_id)) WITH CHECK(EXISTS(SELECT 1 FROM conversations c WHERE c.id=conversation_id))`,
    );
    await r.query(
      `CREATE POLICY visitor_source ON knowledge_sources FOR SELECT TO ai_saas_visitor USING(chatbot_id=${bid} AND state='active' AND active_revision=(nullif(current_setting('app.visitor_knowledge',true),'')::jsonb->>id::text)::integer)`,
    );
    for (const table of ['knowledge_chunks', 'ingestion_jobs', 'website_pages']) {
      await r.query(
        `CREATE POLICY visitor_knowledge ON ${table} FOR SELECT TO ai_saas_visitor USING(EXISTS(SELECT 1 FROM knowledge_sources s WHERE s.id=source_id AND s.active_revision=${table}.revision))`,
      );
    }
    await r.query(
      'GRANT EXECUTE ON FUNCTION knowledge_cosine_similarity(real[],real[]) TO ai_saas_visitor',
    );
  }
  async down(r: QueryRunner): Promise<void> {
    for (const table of ['knowledge_chunks', 'ingestion_jobs', 'website_pages'])
      await r.query(`DROP POLICY visitor_knowledge ON ${table}`);
    for (const [table, policy] of [
      ['chatbots', 'visitor_bot'],
      ['knowledge_sources', 'visitor_source'],
      ['conversations', 'visitor_conversation'],
      ['conversation_messages', 'visitor_message'],
    ])
      await r.query(`DROP POLICY ${policy} ON ${table}`);
    await r.query(
      'ALTER TABLE conversations DROP CONSTRAINT conversation_visitor, DROP COLUMN visitor_hash',
    );
    await r.query('DROP TABLE public_chat_limits,chatbot_publications');
  }
}
