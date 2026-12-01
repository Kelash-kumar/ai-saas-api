import type { EntityManager } from 'typeorm';
import { initialEmbeddingProfile } from '../ai-providers/model-registry';
import type { Candidate, Passage } from './retrieval.types';
import { retrievalLimits } from './retrieval.types';
import { lexicalQuery } from './retrieval-query';

const columns = `c.source_id AS "sourceId",c.revision,c.ordinal,c.page,s.name AS label,s.kind,c.content,p.url`;
const tables = `knowledge_chunks c JOIN knowledge_sources s ON s.id=c.source_id JOIN chatbots b ON b.id=s.chatbot_id
  JOIN ingestion_jobs j ON j.source_id=c.source_id AND j.revision=c.revision AND j.operation='ingest'
  LEFT JOIN website_pages p ON p.source_id=c.source_id AND p.revision=c.revision AND p.page=c.page`;
const scope = `b.workspace_id=$1 AND b.id=$2 AND b.status<>'deleting' AND s.state='active' AND c.revision=s.active_revision
  AND j.status='completed' AND j.input->>'embeddingProfileKey'=$3`;

export const vectorSearchSql = `WITH eligible AS MATERIALIZED (SELECT ${columns},c.embedding FROM ${tables} WHERE ${scope}),
      scored AS MATERIALIZED (SELECT "sourceId",revision,ordinal,page,label,kind,content,url,knowledge_cosine_similarity(embedding,$4::real[]) AS similarity FROM eligible)
      SELECT * FROM scored WHERE similarity >= $5 ORDER BY similarity DESC,"sourceId",ordinal LIMIT ${retrievalLimits.candidates}`;

export class RetrievalRepository {
  constructor(
    private readonly manager: EntityManager,
    private readonly workspaceId: string,
    private readonly botId: string,
  ) {}
  private parameters() {
    return [this.workspaceId, this.botId, initialEmbeddingProfile.key];
  }
  async sourceCount(): Promise<number> {
    const rows = await this.manager.query<Array<{ total: number }>>(
      `SELECT count(*)::int AS total FROM knowledge_sources s JOIN chatbots b ON b.id=s.chatbot_id
      JOIN ingestion_jobs j ON j.source_id=s.id AND j.revision=s.active_revision AND j.operation='ingest'
      WHERE b.workspace_id=$1 AND b.id=$2 AND s.state='active' AND j.status='completed' AND j.input->>'embeddingProfileKey'=$3`,
      this.parameters(),
    );
    return rows[0]?.total ?? 0;
  }
  keyword(terms: string[]): Promise<Candidate[]> {
    if (!terms.length) return Promise.resolve([]);
    return this.manager.query<Candidate[]>(
      `WITH q AS (SELECT websearch_to_tsquery('simple',$4) simple,websearch_to_tsquery('english',$4) english)
      SELECT ${columns},(ts_rank_cd(to_tsvector('simple',c.content),q.simple,32)+ts_rank_cd(to_tsvector('english',c.content),q.english,32)+coverage.matched::float8/cardinality($5::text[])) AS "lexicalScore"
      FROM ${tables} CROSS JOIN q CROSS JOIN LATERAL (SELECT count(*)::int matched FROM unnest($5::text[]) term
        WHERE to_tsvector('simple',c.content)@@plainto_tsquery('simple',term) OR to_tsvector('english',c.content)@@plainto_tsquery('english',term)) coverage
      WHERE ${scope} AND (to_tsvector('simple',c.content)@@q.simple OR to_tsvector('english',c.content)@@q.english)
        AND coverage.matched>=GREATEST(1,ceil(cardinality($5::text[])*0.4))
      ORDER BY "lexicalScore" DESC,c.source_id,c.ordinal LIMIT ${retrievalLimits.candidates}`,
      [...this.parameters(), lexicalQuery(terms), terms],
    );
  }
  async vector(vector: number[]): Promise<{ candidates: Candidate[]; available: boolean }> {
    // Filter tenant/bot/revision before exact scoring. No global approximate candidate pool.
    await this.manager.query('SAVEPOINT retrieval_vector');
    try {
      const candidates = await this.manager.query<Candidate[]>(vectorSearchSql, [
        ...this.parameters(),
        vector,
        retrievalLimits.minimumSimilarity,
      ]);
      await this.manager.query('RELEASE SAVEPOINT retrieval_vector');
      return { candidates, available: true };
    } catch (error) {
      await this.manager.query('ROLLBACK TO SAVEPOINT retrieval_vector');
      await this.manager.query('RELEASE SAVEPOINT retrieval_vector');
      if (error && typeof error === 'object' && 'code' in error && error.code === '57014')
        return { candidates: [], available: false };
      throw error;
    }
  }
  hydrate(keys: Passage[]): Promise<Passage[]> {
    if (!keys.length) return Promise.resolve([]);
    return this.manager.query<Passage[]>(
      `SELECT ${columns} FROM ${tables}
      JOIN jsonb_to_recordset($4::jsonb) AS wanted("sourceId" uuid,revision integer,ordinal integer)
      ON wanted."sourceId"=c.source_id AND wanted.revision=c.revision AND wanted.ordinal=c.ordinal
      WHERE ${scope}`,
      [
        ...this.parameters(),
        JSON.stringify(
          keys.map((key) => ({
            sourceId: key.sourceId,
            revision: key.revision,
            ordinal: key.ordinal,
          })),
        ),
      ],
    );
  }
}
