import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import type { Principal } from '../auth/interfaces/auth.types';
import { WebsiteService } from './website.service';
import { WebsiteCreateDto, WebsiteRevisionDto, WebsiteSelectDto } from './website.dto';
@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces/:workspaceId/bots/:botId/sources', version: '1' })
export class WebsiteController {
  constructor(private readonly service: WebsiteService) {}
  @Post('website') create(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Body() input: WebsiteCreateDto,
  ) {
    return this.service.create(a, w, b, input);
  }
  @Get(':sourceId/website') detail(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Param('sourceId', ParseUUIDPipe) s: string,
  ) {
    return this.service.detail(a, w, b, s);
  }
  @Post(':sourceId/website/discover') discover(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Param('sourceId', ParseUUIDPipe) s: string,
    @Body() input: WebsiteRevisionDto,
  ) {
    return this.service.discover(a, w, b, s, input.expectedRevision);
  }
  @Post(':sourceId/website/select') select(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Param('sourceId', ParseUUIDPipe) s: string,
    @Body() input: WebsiteSelectDto,
  ) {
    return this.service.select(a, w, b, s, input);
  }
}
