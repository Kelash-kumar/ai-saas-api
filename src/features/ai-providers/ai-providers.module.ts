import { Module } from '@nestjs/common';
import { RuntimeConfigModule } from '../../core/config/runtime-config.module';
import { EMBEDDING_PROVIDER } from './interfaces/ai-provider.port';
import { OpenAiEmbeddingProvider } from './embedding-provider.service';
import { ProviderRegistryModule } from './provider-registry.module';
import { UsageAccountingModule } from '../usage/usage-accounting.module';
import { StorageModule } from '../../core/storage/storage.module';
import { MeteredEmbeddingProvider } from './metered-embedding.service';
import { ChatGenerationProvider } from './chat-generation.service';
@Module({
  imports: [RuntimeConfigModule, ProviderRegistryModule, UsageAccountingModule, StorageModule],
  providers: [
    ChatGenerationProvider,
    OpenAiEmbeddingProvider,
    MeteredEmbeddingProvider,
    { provide: EMBEDDING_PROVIDER, useExisting: MeteredEmbeddingProvider },
  ],
  exports: [EMBEDDING_PROVIDER, MeteredEmbeddingProvider, ChatGenerationProvider],
})
export class AiProvidersModule {}
