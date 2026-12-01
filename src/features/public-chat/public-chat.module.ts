import { Module } from '@nestjs/common';
import { VisitorAccessModule } from './visitor-access.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { PublicationService } from './publication.service';
import { PublicationController } from './publication.controller';
import { PublicChatController } from './public-chat.controller';
@Module({
  imports: [VisitorAccessModule, ConversationsModule, WorkspacesModule],
  providers: [PublicationService],
  controllers: [PublicationController, PublicChatController],
})
export class PublicChatModule {}
