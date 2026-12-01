import type { Candidate, Passage, RetrievedPassage } from './retrieval.types';
import { retrievalLimits } from './retrieval.types';
export function passageKey(passage: Pick<Passage, 'sourceId' | 'revision' | 'ordinal'>): string {
  return `${passage.sourceId}.${passage.revision}.${passage.ordinal}`;
}

/** Reciprocal-rank fusion avoids treating cosine/lexical scores as calibrated confidence. */
export function rankPassages(
  keyword: Candidate[],
  semantic: Candidate[],
): Array<Candidate & { match: 'keyword' | 'semantic' | 'both' }> {
  const scores = new Map<
    string,
    { candidate: Candidate; score: number; keyword: boolean; semantic: boolean }
  >();
  for (const [mode, rows] of [
    ['keyword', keyword],
    ['semantic', semantic],
  ] as const) {
    rows.forEach((candidate, index) => {
      const key = passageKey(candidate);
      const entry = scores.get(key) ?? { candidate, score: 0, keyword: false, semantic: false };
      entry.score += 1 / (60 + index + 1);
      entry[mode] = true;
      scores.set(key, entry);
    });
  }
  return [...scores.values()]
    .sort(
      (a, b) => b.score - a.score || passageKey(a.candidate).localeCompare(passageKey(b.candidate)),
    )
    .map((item) => ({
      ...item.candidate,
      match: item.keyword && item.semantic ? 'both' : item.keyword ? 'keyword' : 'semantic',
    }));
}
export function buildContext(ranked: ReturnType<typeof rankPassages>, current: Passage[]) {
  const byKey = new Map(current.map((passage) => [passageKey(passage), passage]));
  const passages: RetrievedPassage[] = [];
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  let context = '';
  for (const candidate of ranked) {
    const passage = byKey.get(passageKey(candidate));
    if (!passage) continue;
    const fingerprint = passage.content.replace(/\s+/g, ' ').trim();
    if (
      seen.has(fingerprint) ||
      (counts.get(passage.sourceId) ?? 0) >= retrievalLimits.maximumPerSource
    )
      continue;
    const reference = 'S' + (passages.length + 1);
    const block =
      JSON.stringify({
        reference,
        sourceId: passage.sourceId,
        source: passage.label,
        revision: passage.revision,
        page: passage.page,
        passage: passage.ordinal + 1,
        content: passage.content,
      }) + '\n';
    if (Buffer.byteLength(context + block, 'utf8') > retrievalLimits.contextBytes) continue;
    passages.push({
      ...passage,
      reference,
      citationId: passageKey(passage),
      match: candidate.match,
    });
    context += block;
    seen.add(fingerprint);
    counts.set(passage.sourceId, (counts.get(passage.sourceId) ?? 0) + 1);
    if (passages.length >= retrievalLimits.passages) break;
  }
  return { passages, context, contextBytes: Buffer.byteLength(context, 'utf8') };
}
