import { VisitorAccess } from '../src/features/public-chat/visitor-access.service';
import { RuntimeConfig } from '../src/core/config/runtime-config.service';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { ConfigService } from '@nestjs/config';
import { DatabaseHarness } from '../test/database/database-harness';
import { loadCliConfig } from '../src/core/config/load-cli-config';
import { AuthConfig } from '../src/core/config/auth-config.service';
import { LocalObjectStorage } from '../src/core/storage/local-object-storage';
import { WorkspaceAccess } from '../src/features/workspaces/workspace-access.service';
import { WorkspacesService } from '../src/features/workspaces/workspaces.service';
import { ChatbotsService } from '../src/features/chatbots/chatbots.service';
import { ModelCatalogReader } from '../src/features/ai-providers/model-catalog-reader';
import { ProviderRegistry } from '../src/features/ai-providers/provider-registry.service';
import { KnowledgeService } from '../src/features/knowledge/knowledge.service';
import { UserEntity } from '../src/features/users/entities/user.entity';
import { KnowledgeSourceEntity } from '../src/features/knowledge/entities/knowledge-source.entity';
import { IngestionJobEntity } from '../src/features/ingestion/entities/ingestion-job.entity';
import { KnowledgeChunkEntity } from '../src/features/knowledge/entities/knowledge-chunk.entity';
import { RetrievalService } from '../src/features/retrieval/retrieval.service';
import { OpenAiEmbeddingProvider } from '../src/features/ai-providers/embedding-provider.service';
import { IngestionError } from '../src/features/ingestion/ingestion-error';
import { chunkDocument } from '../src/features/ingestion/text-chunker';
import { initialEmbeddingProfile } from '../src/features/ai-providers/model-registry';
import type { Principal } from '../src/features/auth/interfaces/auth.types';
import type { EmbeddingProvider } from '../src/features/ai-providers/interfaces/ai-provider.port';
type Fixture = {
  version: string;
  sources: {
    key: string;
    title: string;
    kind: 'pdf' | 'text';
    pages: { page: number; text: string }[];
  }[];
  cases: { id: string; query: string; source: string | null; page?: number }[];
};
const fixture = JSON.parse(readFileSync('test/fixtures/rag/retrieval-v1.json', 'utf8')) as Fixture;
const vector = (index: number) => Array.from({ length: 1536 }, (_, i) => (i === index ? 1 : 0));
async function main() {
  const db = await DatabaseHarness.create();
  try {
    const config = loadCliConfig(),
      access = new WorkspaceAccess(db.source),
      workspaces = new WorkspacesService(access),
      bots = new ChatbotsService(
        access,
        new ModelCatalogReader(new ProviderRegistry(new ConfigService(config.environment))),
      ),
      storage = new LocalObjectStorage(new AuthConfig(new ConfigService(config.environment))),
      knowledge = new KnowledgeService(access, storage);
    const live = process.argv.includes('--live');
    const provider: EmbeddingProvider = live
      ? new OpenAiEmbeddingProvider(new ProviderRegistry(new ConfigService(config.environment)))
      : {
          embed(request) {
            return Promise.resolve({
              vectors: request.texts.map((text) =>
                vector(
                  Math.max(
                    0,
                    fixture.cases.findIndex((item) => item.query === text) % fixture.sources.length,
                  ),
                ),
              ),
              inputTokens: request.texts.length,
            });
          },
        };
    const visitors = new VisitorAccess(
      db.source,
      new AuthConfig(new ConfigService(config.environment)),
      new RuntimeConfig(new ConfigService(config.environment)),
    );
    const search = new RetrievalService(access, visitors, provider);
    const people: Principal[] = [];
    for (let i = 0; i < 3; i++) {
      const user = await db.source.getRepository(UserEntity).save({
        email: 'm5-' + randomUUID() + '@example.test',
        passwordHash: 'no-login',
        emailVerifiedAt: new Date(),
      });
      people.push({
        userId: user.id,
        email: user.email,
        userType: 'customer',
        sessionId: randomUUID(),
      });
    }
    const [owner, viewer, outsider] = people as [Principal, Principal, Principal];
    const workspace = await workspaces.create(owner, 'M5 fixture'),
      other = await workspaces.create(outsider, 'Other tenant');
    await workspaces.addMember(owner, workspace.id, { email: viewer.email, role: 'viewer' });
    const bot = await bots.create(owner, workspace.id, { name: 'M5 assistant' }),
      sibling = await bots.create(owner, workspace.id, { name: 'Sibling' }),
      foreign = await bots.create(outsider, other.id, { name: 'Foreign assistant' });
    const ids = new Map<string, string>();
    async function seed(
      botId: string,
      key: string,
      title: string,
      kind: 'pdf' | 'text',
      pages: { page: number; text: string }[],
      revision = 1,
      activeRevision: number | null = revision,
    ) {
      const source = await db.source.getRepository(KnowledgeSourceEntity).save({
        chatbotId: botId,
        name: title,
        kind,
        revision,
        activeRevision,
        state: 'active',
        config: { objectKey: 'unused' },
      });
      await db.source.getRepository(IngestionJobEntity).save({
        sourceId: source.id,
        revision,
        operation: 'ingest',
        status: 'completed',
        input: {
          objectKey: 'unused',
          contentType: kind === 'pdf' ? 'application/pdf' : 'text/plain',
          expectedBytes: 1,
          expiresAt: new Date().toISOString(),
          profile: 'knowledge-v1',
          embeddingProfileKey: initialEmbeddingProfile.key,
        },
      });
      const chunks = chunkDocument(pages);
      const embedded = live
        ? await provider.embed({
            profileKey: initialEmbeddingProfile.key,
            texts: chunks.map((chunk) => chunk.content),
            signal: AbortSignal.timeout(30000),
          })
        : {
            vectors: chunks.map(() =>
              vector(
                Math.max(
                  0,
                  fixture.sources.findIndex((s) => s.key === key),
                ),
              ),
            ),
          };
      await db.source.getRepository(KnowledgeChunkEntity).insert(
        chunks.map((chunk, i) => ({
          ...chunk,
          sourceId: source.id,
          revision,
          embedding: embedded.vectors[i]!,
        })),
      );
      return source.id;
    }
    for (const source of fixture.sources)
      ids.set(source.key, await seed(bot.id, source.key, source.title, source.kind, source.pages));
    await seed(sibling.id, 'codes', 'Sibling secret', 'text', [
      { page: 1, text: 'SIBLING-PRIVATE-991 CD-204' },
    ]);
    const foreignSource = await seed(foreign.id, 'codes', 'Foreign secret', 'text', [
      { page: 1, text: 'FOREIGN-PRIVATE-775 CD-204' },
    ]);
    const rows = [];
    let hits = 0,
      empty = 0;
    for (const test of fixture.cases) {
      const start = performance.now();
      const result = await search.retrieve(owner, workspace.id, bot.id, {
        query: test.query,
        mode: 'keyword',
      });
      const passed = test.source
        ? result.passages.some((p) => p.sourceId === ids.get(test.source!) && p.page === test.page)
        : result.passages.length === 0;
      if (test.source && passed) hits++;
      if (!test.source && passed) empty++;
      for (const passage of result.passages) {
        const cited = await search.citation(owner, workspace.id, bot.id, passage.citationId);
        assert.equal(cited.content, passage.content);
        assert.equal(cited.revision, passage.revision);
      }
      assert.ok(result.contextBytes <= 12000);
      rows.push({
        id: test.id,
        passed,
        results: result.passages.length,
        ms: Math.round(performance.now() - start),
      });
    }
    const recall = hits / fixture.cases.filter((c) => c.source).length,
      emptyRate = empty / fixture.cases.filter((c) => !c.source).length;
    const fallbackSearch = new RetrievalService(access, visitors, {
      embed() {
        return Promise.reject(new IngestionError('EMBEDDING_NOT_CONFIGURED'));
      },
    });
    const fallback = await fallbackSearch.retrieve(owner, workspace.id, bot.id, {
      query: 'CD-204',
      mode: 'hybrid',
    });
    assert.equal(fallback.mode, 'keyword');
    assert.equal(fallback.warning, 'SEMANTIC_NOT_CONFIGURED');
    assert.ok(fallback.passages.length);
    const semantic = new RetrievalService(
      access,
      visitors,
      live
        ? provider
        : {
            embed() {
              return Promise.resolve({ vectors: [vector(0)], inputTokens: 1 });
            },
          },
    );
    const hybrid = await semantic.retrieve(owner, workspace.id, bot.id, {
      query: 'purchase reimbursement',
      mode: 'hybrid',
    });
    assert.equal(hybrid.mode, 'hybrid');
    assert.ok(hybrid.passages.some((p) => p.sourceId === ids.get('refunds')));
    assert.ok(hybrid.passages.every((p) => p.sourceId !== foreignSource));
    await assert.rejects(() =>
      search.retrieve(outsider, workspace.id, bot.id, { query: 'refund', mode: 'keyword' }),
    );
    await assert.rejects(() =>
      search.retrieve(owner, other.id, foreign.id, { query: 'refund', mode: 'keyword' }),
    );
    await assert.rejects(() =>
      search.retrieve(owner, workspace.id, foreign.id, { query: 'refund', mode: 'keyword' }),
    );
    await assert.rejects(() =>
      search.citation(owner, workspace.id, bot.id, foreignSource + '.1.0'),
    );
    assert.equal(
      (
        await search.retrieve(owner, workspace.id, bot.id, {
          query: 'SIBLING-PRIVATE-991',
          mode: 'keyword',
        })
      ).passages.length,
      0,
    );
    assert.equal(
      (
        await search.retrieve(owner, workspace.id, bot.id, {
          query: 'FOREIGN-PRIVATE-775',
          mode: 'keyword',
        })
      ).passages.length,
      0,
    );
    const ready = await search.retrieve(viewer, workspace.id, bot.id, {
      query: 'CD-204',
      mode: 'keyword',
    });
    assert.ok(ready.passages.length);
    await workspaces.removeMember(owner, workspace.id, viewer.userId);
    await assert.rejects(() =>
      search.retrieve(viewer, workspace.id, bot.id, { query: 'CD-204', mode: 'keyword' }),
    );
    await assert.rejects(() =>
      search.citation(viewer, workspace.id, bot.id, ready.passages[0]!.citationId),
    );
    const codesId = ids.get('codes')!;
    await db.source
      .getRepository(KnowledgeSourceEntity)
      .update(codesId, { revision: 2, activeRevision: 2 });
    await db.source.getRepository(IngestionJobEntity).save({
      sourceId: codesId,
      revision: 2,
      operation: 'ingest',
      status: 'completed',
      input: {
        objectKey: 'unused',
        contentType: 'text/plain',
        expectedBytes: 1,
        expiresAt: new Date().toISOString(),
        profile: 'knowledge-v1',
        embeddingProfileKey: initialEmbeddingProfile.key,
      },
    });
    await db.source.getRepository(KnowledgeChunkEntity).insert({
      sourceId: codesId,
      revision: 2,
      ordinal: 0,
      page: 1,
      content: 'New model NEW-808 replaces the controller.',
      embedding: vector(1),
    });
    assert.equal(
      (await search.retrieve(owner, workspace.id, bot.id, { query: 'CD-204', mode: 'keyword' }))
        .passages.length,
      0,
    );
    await assert.rejects(() =>
      search.citation(owner, workspace.id, bot.id, ready.passages[0]!.citationId),
    );
    const refund = await search.retrieve(owner, workspace.id, bot.id, {
      query: 'refund',
      mode: 'keyword',
    });
    await knowledge.remove(owner, workspace.id, bot.id, ids.get('refunds')!);
    assert.equal(
      (await search.retrieve(owner, workspace.id, bot.id, { query: 'refund', mode: 'keyword' }))
        .passages.length,
      0,
    );
    await assert.rejects(() =>
      search.citation(owner, workspace.id, bot.id, refund.passages[0]!.citationId),
    );
    const report = {
      version: fixture.version,
      embeddingMode: live
        ? 'OpenAI: live provider calls'
        : 'controlled vector fixture; not semantic model quality',
      keywordSourceRecallAt6: recall,
      unrelatedEmptyRate: emptyRate,
      citationAccuracy: 1,
      hybridParaphraseFixture: 'passed',
      isolation: 'passed',
      cases: rows,
    };
    mkdirSync('.local', { recursive: true });
    writeFileSync('.local/m5-retrieval-evaluation.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    assert.equal(recall, 1);
    assert.equal(emptyRate, 1);
    console.log('M5 focused retrieval check passed.');
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
