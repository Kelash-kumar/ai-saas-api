import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import type { Principal } from '../auth/interfaces/auth.types';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import { ChatbotAvatarsService } from './chatbot-avatars.service';
@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces/:workspaceId/bots/:botId/avatars', version: '1' })
export class ChatbotAvatarsController {
  constructor(private readonly service: ChatbotAvatarsService) {}
  @Post() upload(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Req() request: Request,
  ) {
    return this.service.upload(actor, workspace, bot, request.body as unknown);
  }
  @Get(':id') async get(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return new StreamableFile(await this.service.get(actor, workspace, bot, id), {
      type: 'image/webp',
      disposition: 'inline',
    });
  }
}
