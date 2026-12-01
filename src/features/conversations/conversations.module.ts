import { VisitorAccessModule } from '../public-chat/visitor-access.module';
import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { RetrievalModule } from '../retrieval/retrieval.module';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { ProviderRegistryModule } from '../ai-providers/provider-registry.module';
import { ModelCatalogModule } from '../ai-providers/model-catalog.module';
import { UsageAccountingModule } from '../usage/usage-accounting.module';
import { ConversationsService } from './conversations.service';
import { ConversationRuntimeRepository } from './conversation.repository';
import { ChatRuntime } from './chat-runtime.service';
import { ConversationsController } from './conversations.controller';
@Module({
  imports: [
    VisitorAccessModule,
    WorkspacesModule,
    RetrievalModule,
    AiProvidersModule,
    ProviderRegistryModule,
    ModelCatalogModule,
    UsageAccountingModule,
  ],
  providers: [ConversationsService, ConversationRuntimeRepository, ChatRuntime],
  controllers: [ConversationsController],
  exports: [ConversationsService, ChatRuntime],
})
export class ConversationsModule {}
