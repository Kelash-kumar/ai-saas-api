import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Patch,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import type { Principal } from '../auth/interfaces/auth.types';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import { KnowledgeService } from './knowledge.service';
import { CreateUploadDto, ReplaceUploadDto, TextSourceDto } from './knowledge.dto';

@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces/:workspaceId/bots/:botId/sources', version: '1' })
export class KnowledgeController {
  constructor(private readonly service: KnowledgeService) {}
  @Post('text') text(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Body() input: TextSourceDto,
  ) {
    return this.service.text(actor, workspace, bot, input);
  }
  @Get(':id') detail(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.detail(actor, workspace, bot, id);
  }
  @Patch(':id/text') edit(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: TextSourceDto,
  ) {
    return this.service.text(actor, workspace, bot, input, id);
  }
  @Post(':id/uploads') replace(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ReplaceUploadDto,
  ) {
    return this.service.create(actor, workspace, bot, input, id, input.expectedRevision);
  }
  @Get() list(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
  ) {
    return this.service.list(actor, workspace, bot);
  }
  @Post('uploads') create(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Body() input: CreateUploadDto,
  ) {
    return this.service.create(actor, workspace, bot, input);
  }
  @Put(':id/upload') upload(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-upload-token') token: string | undefined,
    @Headers('content-type') contentType: string | undefined,
    @Req() request: Request,
  ) {
    return this.service.upload(actor, workspace, bot, id, token ?? '', contentType ?? '', request);
  }
  @Post(':id/retry') retry(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.retry(actor, workspace, bot, id);
  }
  @Delete(':id') remove(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspace: string,
    @Param('botId', ParseUUIDPipe) bot: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(actor, workspace, bot, id);
  }
}
