import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import type { Principal } from '../auth/interfaces/auth.types';
import { PublicationService } from './publication.service';
import { PublishDto } from './public-chat.dto';
@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces/:workspaceId/bots/:botId/publication', version: '1' })
export class PublicationController {
  constructor(private readonly service: PublicationService) {}
  @Get() get(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
  ) {
    return this.service.get(a, w, b);
  }
  @Post() publish(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Body() input: PublishDto,
  ) {
    return this.service.publish(a, w, b, input);
  }
  @Post('pause') pause(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
  ) {
    return this.service.pause(a, w, b);
  }
}
