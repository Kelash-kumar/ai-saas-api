import type { MigrationInterface, QueryRunner } from 'typeorm';
export class WebsiteKnowledge1795410000000 implements MigrationInterface {
  name = 'WebsiteKnowledge1795410000000';
  async up(r: QueryRunner): Promise<void> {
    await r.query(
      `CREATE TABLE website_pages(source_id uuid NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,revision integer NOT NULL CHECK(revision>0),page integer NOT NULL CHECK(page>0),url varchar(2048) NOT NULL,content_hash char(64) NOT NULL,PRIMARY KEY(source_id,revision,page),UNIQUE(source_id,revision,url))`,
    );
    await r.query('ALTER TABLE website_pages ENABLE ROW LEVEL SECURITY');
    await r.query('ALTER TABLE website_pages FORCE ROW LEVEL SECURITY');
    await r.query('GRANT SELECT ON website_pages TO ai_saas_workspace');
    await r.query('GRANT SELECT,INSERT,DELETE ON website_pages TO ai_saas_ingestion');
    await r.query(
      'CREATE POLICY website_pages_read ON website_pages FOR SELECT TO ai_saas_workspace USING(EXISTS(SELECT 1 FROM knowledge_sources s WHERE s.id=source_id))',
    );
    await r.query(
      "CREATE POLICY website_pages_worker ON website_pages TO ai_saas_ingestion USING(source_id=nullif(current_setting('app.ingestion_source',true),'')::uuid) WITH CHECK(source_id=nullif(current_setting('app.ingestion_source',true),'')::uuid)",
    );
    await r.query('ALTER TABLE usage_operations DROP CONSTRAINT usage_operations_kind_check');
    await r.query(
      "ALTER TABLE usage_operations ADD CONSTRAINT usage_operations_kind_check CHECK(kind IN ('knowledge_embedding','search_embedding','chat_generation','website_crawl'))",
    );
  }
  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TABLE website_pages');
    await r.query('ALTER TABLE usage_operations DROP CONSTRAINT usage_operations_kind_check');
    await r.query(
      "ALTER TABLE usage_operations ADD CONSTRAINT usage_operations_kind_check CHECK(kind IN ('knowledge_embedding','search_embedding','chat_generation'))",
    );
  }
}
