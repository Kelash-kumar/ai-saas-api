import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { setTimeout } from 'node:timers/promises';
import { DatabaseModule } from './core/database/database.module';
import { StorageModule } from './core/storage/storage.module';
import { IngestionWorker } from './features/ingestion/ingestion-worker.service';
import { ingestionLimits } from './features/ingestion/ingestion.constants';
import { AiProvidersModule } from './features/ai-providers/ai-providers.module';
import { KnowledgeIndexer } from './features/ingestion/knowledge-indexer';
import { DocumentParser } from './features/ingestion/document-parser';
import { WebsiteWorkerModule } from './features/websites/website-worker.module';

@Module({
  imports: [DatabaseModule, StorageModule, AiProvidersModule, WebsiteWorkerModule],
  providers: [IngestionWorker, KnowledgeIndexer, DocumentParser],
})
class IngestionWorkerModule {}

async function main() {
  const app = await NestFactory.createApplicationContext(IngestionWorkerModule);
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const worker = app.get(IngestionWorker);
    do {
      try {
        await worker.tick();
      } catch (error) {
        if (process.argv.includes('--once')) throw error;
        console.error('Ingestion polling failed; durable jobs will be retried.');
      }
      if (process.argv.includes('--once')) break;
      if (!stopping) await setTimeout(ingestionLimits.pollMs);
    } while (!stopping);
  } finally {
    await app.close();
  }
}
void main().catch(() => {
  console.error('Ingestion worker stopped. Check database and private storage availability.');
  process.exitCode = 1;
});
