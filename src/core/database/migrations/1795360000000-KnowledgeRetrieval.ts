import type { MigrationInterface, QueryRunner } from 'typeorm';
export class KnowledgeRetrieval1795360000000 implements MigrationInterface {
  name = 'KnowledgeRetrieval1795360000000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE FUNCTION knowledge_cosine_similarity(a real[],b real[]) RETURNS double precision LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT CASE WHEN cardinality(a)<>1536 OR cardinality(b)<>1536 THEN NULL ELSE
      sum(x::double precision*y::double precision)/nullif(sqrt(sum(x::double precision*x::double precision)*sum(y::double precision*y::double precision)),0) END
    FROM unnest(a,b) AS components(x,y)
  $$`);
    await runner.query(
      'REVOKE ALL ON FUNCTION knowledge_cosine_similarity(real[],real[]) FROM PUBLIC',
    );
    await runner.query(
      'GRANT EXECUTE ON FUNCTION knowledge_cosine_similarity(real[],real[]) TO ai_saas_workspace',
    );
    await runner.query(
      "CREATE INDEX ix_knowledge_chunks_search_english ON knowledge_chunks USING gin(to_tsvector('english',content))",
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP INDEX ix_knowledge_chunks_search_english');
    await runner.query('DROP FUNCTION knowledge_cosine_similarity(real[],real[])');
  }
}
