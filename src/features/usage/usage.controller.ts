import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Authenticated, Permissions } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import type { Principal } from '../auth/interfaces/auth.types';
import { UsageService } from './usage.service';
import { ReconcileUsageDto, UsageCapDto, UsagePolicyDto } from './usage.dto';
@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces/:workspaceId', version: '1' })
export class UsageController {
  constructor(private readonly service: UsageService) {}
  @Get('usage') get(@CurrentUser() a: Principal, @Param('workspaceId', ParseUUIDPipe) w: string) {
    return this.service.snapshot(a, w);
  }
  @Patch('usage') cap(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() input: UsageCapDto,
  ) {
    return this.service.cap(a, w, input);
  }
  @Patch('bots/:botId/limits') botCap(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Body() input: UsageCapDto,
  ) {
    return this.service.cap(a, w, input, b);
  }
  @Post('usage/recover') recover(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
  ) {
    return this.service.recover(a, w);
  }
}
@Permissions('usage.manage')
@UseGuards(AuthOriginGuard)
@Controller({ path: 'usage-admin/workspaces', version: '1' })
export class UsageAdminController {
  constructor(private readonly service: UsageService) {}
  @Get() list() {
    return this.service.workspaces();
  }
  @Get(':workspaceId') get(@Param('workspaceId', ParseUUIDPipe) w: string) {
    return this.service.adminSnapshot(w);
  }
  @Patch(':workspaceId') policy(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() input: UsagePolicyDto,
  ) {
    return this.service.policy(a, w, input);
  }
  @Post(':workspaceId/operations/:operationId/reconcile') reconcile(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('operationId', ParseUUIDPipe) id: string,
    @Body() input: ReconcileUsageDto,
  ) {
    return this.service.reconcile(a, w, id, input);
  }
}
