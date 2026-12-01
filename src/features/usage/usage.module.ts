import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { UsageAccountingModule } from './usage-accounting.module';
import { UsageService } from './usage.service';
import { UsageController, UsageAdminController } from './usage.controller';
@Module({
  imports: [WorkspacesModule, AuthorizationModule, AiProvidersModule, UsageAccountingModule],
  providers: [UsageService],
  controllers: [UsageController, UsageAdminController],
})
export class UsageModule {}
