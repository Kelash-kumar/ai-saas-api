import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import type { Principal } from '../auth/interfaces/auth.types';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import { WorkspacesService } from './workspaces.service';
import {
  AddWorkspaceMemberDto,
  MemberRoleDto,
  TransferWorkspaceDto,
  WorkspaceNameDto,
} from './workspace.dto';

@ApiTags('Workspaces')
@ApiBearerAuth()
@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces', version: '1' })
export class WorkspacesController {
  constructor(private readonly service: WorkspacesService) {}
  @Get() list(@CurrentUser() actor: Principal) {
    return this.service.list(actor);
  }
  @Post() create(@CurrentUser() actor: Principal, @Body() input: WorkspaceNameDto) {
    return this.service.create(actor, input.name);
  }
  @Get(':id') get(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(actor, id);
  }
  @Patch(':id') rename(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: WorkspaceNameDto,
  ) {
    return this.service.rename(actor, id, input.name);
  }
  @Delete(':id') remove(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(actor, id);
  }
  @Get(':id/members') members(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.members(actor, id);
  }
  @Post(':id/members') addMember(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: AddWorkspaceMemberDto,
  ) {
    return this.service.addMember(actor, id, input);
  }
  @Patch(':id/members/:userId') changeMember(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() input: MemberRoleDto,
  ) {
    return this.service.changeMember(actor, id, userId, input);
  }
  @Delete(':id/members/:userId') removeMember(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.service.removeMember(actor, id, userId);
  }
  @Post(':id/transfer') transfer(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: TransferWorkspaceDto,
  ) {
    return this.service.transfer(actor, id, input.userId);
  }
}
