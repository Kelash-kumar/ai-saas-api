export interface Passage {
  sourceId: string;
  revision: number;
  ordinal: number;
  page: number;
  label: string;
  kind: 'pdf' | 'text' | 'website';
  url?: string | null;
  content: string;
}
export interface Candidate extends Passage {
  lexicalScore?: number;
  similarity?: number;
}
export interface RetrievedPassage extends Passage {
  reference: string;
  citationId: string;
  match: 'keyword' | 'semantic' | 'both';
}
export const retrievalLimits = Object.freeze({
  version: 'retrieval-v1',
  candidates: 40,
  passages: 6,
  contextBytes: 12000,
  minimumSimilarity: 0.5,
  maximumPerSource: 3,
});
