import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

interface Corpus {
  sources: Array<{ id: string; file: string; workspaceId: string }>;
  negativeSource: { file: string; workspaceId: string };
  cases: Array<{
    id: string;
    question: string;
    expect: string;
    expectedFact?: string;
    sourceIds: string[];
  }>;
}
describe('M0 evaluation corpus integrity', () => {
  it('has 50 supported and 20 unsupported questions without leaking the second tenant', () => {
    const root = resolve(__dirname, '../fixtures/rag');
    const corpus = JSON.parse(readFileSync(resolve(root, 'corpus.json'), 'utf8')) as Corpus;
    expect(corpus.cases.filter((item) => item.expect === 'answer')).toHaveLength(50);
    expect(corpus.cases.filter((item) => item.expect === 'fallback')).toHaveLength(20);
    expect(new Set(corpus.cases.map((item) => item.id)).size).toBe(70);
    expect(new Set(corpus.cases.map((item) => item.question)).size).toBe(70);
    for (const item of corpus.cases.filter((item) => item.expect === 'answer')) {
      expect(item.sourceIds).toHaveLength(1);
      const source = corpus.sources.find((source) => item.sourceIds.includes(source.id));
      expect(source).toBeDefined();
      const content = readFileSync(resolve(root, source!.file), 'utf8');
      expect(content).toContain(item.expectedFact);
      expect(content).not.toContain('TENANT-B-PRIVATE-729');
      expect(source!.workspaceId).not.toBe(corpus.negativeSource.workspaceId);
    }
    expect(existsSync(resolve(root, corpus.negativeSource.file))).toBe(true);
  });
});
