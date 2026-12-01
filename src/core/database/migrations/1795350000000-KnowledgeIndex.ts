import type { MigrationInterface, QueryRunner } from 'typeorm';

export class KnowledgeIndex1795350000000 implements MigrationInterface {
  name = 'KnowledgeIndex1795350000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE knowledge_chunks (
      source_id uuid NOT NULL,revision integer NOT NULL,ordinal integer NOT NULL,page integer NOT NULL,content text NOT NULL,embedding real[] NOT NULL,
      CONSTRAINT "PK_knowledge_chunks" PRIMARY KEY(source_id,revision,ordinal),
      CONSTRAINT fk_knowledge_chunks_source FOREIGN KEY(source_id) REFERENCES knowledge_sources(id) ON DELETE CASCADE,
      CONSTRAINT ck_knowledge_chunk_position CHECK(revision>=1 AND ordinal>=0 AND page>=1),
      CONSTRAINT ck_knowledge_chunk_content CHECK(length(btrim(content))>0 AND octet_length(content)<=2000),
      CONSTRAINT ck_knowledge_chunk_vector CHECK(array_ndims(embedding)=1 AND cardinality(embedding)=1536 AND array_position(embedding,NULL) IS NULL AND NOT (embedding && ARRAY['NaN','Infinity','-Infinity']::real[]))
    )`);
    await runner.query(
      "CREATE INDEX ix_knowledge_chunks_search ON knowledge_chunks USING gin(to_tsvector('simple',content))",
    );
    await runner.query('ALTER TABLE knowledge_chunks ENABLE ROW LEVEL SECURITY');
    await runner.query('ALTER TABLE knowledge_chunks FORCE ROW LEVEL SECURITY');
    await runner.query('GRANT SELECT ON knowledge_chunks TO ai_saas_workspace');
    await runner.query('GRANT SELECT,INSERT,DELETE ON knowledge_chunks TO ai_saas_ingestion');
    await runner.query(
      `CREATE POLICY chunk_read ON knowledge_chunks FOR SELECT TO ai_saas_workspace USING(EXISTS(SELECT 1 FROM knowledge_sources s WHERE s.id=knowledge_chunks.source_id AND s.state='active' AND s.active_revision=knowledge_chunks.revision))`,
    );
    const scope = "nullif(current_setting('app.ingestion_source',true),'')::uuid";
    await runner.query(
      `CREATE POLICY worker_chunks ON knowledge_chunks FOR ALL TO ai_saas_ingestion USING(source_id=${scope}) WITH CHECK(source_id=${scope})`,
    );
    // Existing M3 uploads enter the real indexing pipeline; inputs remain immutable.
    await runner.query(
      `UPDATE ingestion_jobs SET status=CASE WHEN status='completed' THEN 'queued' ELSE status END,output_key=NULL,input=input||'{"profile":"knowledge-v1","embeddingProfileKey":"openai:text-embedding-3-small:1536:v1"}'::jsonb,available_at=now(),updated_at=now() WHERE operation='ingest' AND input->>'profile'='upload-validation-v1' AND status<>'cancelled'`,
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE knowledge_chunks');
  }
}
