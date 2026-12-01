import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ChatbotsController } from './chatbots.controller';
import { ChatbotsService } from './chatbots.service';
import { ModelCatalogModule } from '../ai-providers/model-catalog.module';
import { ChatbotAvatarsService } from './chatbot-avatars.service';
import { ChatbotAvatarsController } from './chatbot-avatars.controller';

@Module({
  imports: [WorkspacesModule, ModelCatalogModule],
  controllers: [ChatbotsController, ChatbotAvatarsController],
  providers: [ChatbotsService, ChatbotAvatarsService],
})
export class ChatbotsModule {}
