import { Module } from '@nestjs/common';
import { StorageModule } from '../../core/storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { KnowledgeService } from './knowledge.service';
import { KnowledgeController } from './knowledge.controller';
import { WebsiteService } from '../websites/website.service';
import { WebsiteController } from '../websites/website.controller';
@Module({
  imports: [StorageModule, WorkspacesModule],
  providers: [KnowledgeService, WebsiteService],
  controllers: [KnowledgeController, WebsiteController],
})
export class KnowledgeModule {}
