import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import type { Principal } from '../auth/interfaces/auth.types';
import { RawResponse } from '../../common/http/response.decorator';
import { writeChatStream } from './chat-stream';
import { ConversationsService } from './conversations.service';
import { ChatRuntime } from './chat-runtime.service';
import {
  ConversationDetailDto,
  ConversationListDto,
  CreateConversationDto,
  SendChatDto,
} from './conversation.dto';

@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces/:workspaceId/bots/:botId/conversations', version: '1' })
export class ConversationsController {
  constructor(
    private readonly service: ConversationsService,
    private readonly runtime: ChatRuntime,
  ) {}
  @Get() list(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Query() query: ConversationListDto,
  ) {
    return this.service.list(a, w, b, query);
  }
  @Post() create(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Body() input: CreateConversationDto,
  ) {
    return this.service.create(a, w, b, input.id);
  }
  @Get(':conversationId') detail(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Param('conversationId', ParseUUIDPipe) c: string,
    @Query() q: ConversationDetailDto,
  ) {
    return this.service.detail(a, w, b, c, q.beforeTurn);
  }
  @Post(':conversationId/requests/:requestId/cancel') cancel(
    @CurrentUser() a: Principal,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('botId', ParseUUIDPipe) b: string,
    @Param('conversationId', ParseUUIDPipe) c: string,
    @Param('requestId', ParseUUIDPipe) r: string,
  ) {
    return this.service.cancel(a, w, b, c, r);
  }
  @Post(':conversationId/messages')
  @RawResponse()
  async stream(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('botId', ParseUUIDPipe) botId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() input: SendChatDto,
    @Res() response: Response,
  ): Promise<void> {
    return writeChatStream(response, async (signal) => {
      const claim = await this.service.claim(actor, workspaceId, botId, conversationId, input);
      return this.runtime.run(
        actor,
        { workspaceId, botId, conversationId, requestId: input.requestId },
        claim,
        signal,
      );
    });
  }
}
