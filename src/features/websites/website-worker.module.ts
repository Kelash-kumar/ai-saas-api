import { Module } from '@nestjs/common';
import { StorageModule } from '../../core/storage/storage.module';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { UsageAccountingModule } from '../usage/usage-accounting.module';
import { SafeWebsiteFetcher } from './safe-website-fetcher';
import { CrawlFetcher } from './crawl-fetcher';
import { WebsiteIndexer } from './website-indexer';
@Module({
  imports: [StorageModule, AiProvidersModule, UsageAccountingModule],
  providers: [SafeWebsiteFetcher, CrawlFetcher, WebsiteIndexer],
  exports: [WebsiteIndexer],
})
export class WebsiteWorkerModule {}
