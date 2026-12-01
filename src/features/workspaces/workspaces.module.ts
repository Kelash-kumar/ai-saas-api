import { Module } from '@nestjs/common';
import { WorkspaceAccess } from './workspace-access.service';
import { WorkspacesService } from './workspaces.service';
import { WorkspacesController } from './workspaces.controller';

@Module({
  controllers: [WorkspacesController],
  providers: [WorkspaceAccess, WorkspacesService],
  exports: [WorkspaceAccess],
})
export class WorkspacesModule {}
