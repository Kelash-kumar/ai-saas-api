import { Module } from '@nestjs/common';
import { PublicChatModule } from './features/public-chat/public-chat.module';
import { ManagementModule } from './features/management.module';
import { CoreModule } from './core/core.module';
import { HealthModule } from './features/health/health.module';
import { UsersModule } from './features/users/users.module';
import { AuthorizationModule } from './features/authorization/authorization.module';
import { SessionsModule } from './features/sessions/sessions.module';
import { AuthModule } from './features/auth/auth.module';
import { WorkspacesModule } from './features/workspaces/workspaces.module';
import { ChatbotsModule } from './features/chatbots/chatbots.module';
import { KnowledgeModule } from './features/knowledge/knowledge.module';
import { RetrievalModule } from './features/retrieval/retrieval.module';
import { UsageModule } from './features/usage/usage.module';
import { ConversationsModule } from './features/conversations/conversations.module';

@Module({
  imports: [
    PublicChatModule,
    CoreModule,
    HealthModule,
    UsersModule,
    AuthorizationModule,
    SessionsModule,
    AuthModule,
    ManagementModule,
    WorkspacesModule,
    ChatbotsModule,
    KnowledgeModule,
    RetrievalModule,
    UsageModule,
    ConversationsModule,
  ],
})
export class AppModule {}
