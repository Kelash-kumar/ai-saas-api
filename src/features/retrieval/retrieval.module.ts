import { VisitorAccessModule } from '../public-chat/visitor-access.module';
import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { RetrievalService } from './retrieval.service';
import { RetrievalController } from './retrieval.controller';
@Module({
  imports: [VisitorAccessModule, WorkspacesModule, AiProvidersModule],
  providers: [RetrievalService],
  controllers: [RetrievalController],
  exports: [RetrievalService],
})
export class RetrievalModule {}
