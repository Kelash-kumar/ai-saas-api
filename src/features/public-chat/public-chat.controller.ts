import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/auth.decorators';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import { RawResponse } from '../../common/http/response.decorator';
import { RuntimeConfig } from '../../core/config/runtime-config.service';
import { VisitorAccess } from './visitor-access.service';
import { PublicOriginDto, PublicHistoryDto, VisitorSessionDto } from './public-chat.dto';
import { ChatbotRepository } from '../chatbots/chatbot.repository';
import { ConversationsService } from '../conversations/conversations.service';
import { ChatRuntime } from '../conversations/chat-runtime.service';
import { SendChatDto } from '../conversations/conversation.dto';
import { writeChatStream } from '../conversations/chat-stream';
import type { ChatEvent, Citation } from '../../contracts/chat-v1';
import type { ConversationMessage } from '../../contracts/conversations';
const safeCitations = (citations: Citation[]) =>
  citations.map(({ label, page, reference, url, sourceId }) => ({
    label,
    page,
    reference,
    url,
    sourceId,
  }));
function safeMessage(m: ConversationMessage) {
  return {
    ...m,
    citations: safeCitations(m.citations),
    modelKey: null,
    usageOperationId: null,
    errorCode: null,
  };
}
async function* publicEvents(
  events: AsyncIterable<ChatEvent>,
  errorMessage: string,
): AsyncGenerator<ChatEvent> {
  for await (const event of events) {
    if (event.type === 'usage') continue;
    if (event.type === 'sources')
      yield { ...event, data: { citations: safeCitations(event.data.citations) } };
    else if (event.type === 'error')
      yield {
        ...event,
        data: {
          ...event.data,
          message: errorMessage,
        },
      };
    else yield event;
  }
}
@Public()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'public-chat/:botId', version: '1' })
export class PublicChatController {
  constructor(
    private readonly access: VisitorAccess,
    private readonly config: RuntimeConfig,
    private readonly conversations: ConversationsService,
    private readonly runtime: ChatRuntime,
  ) {}
  @Get('config') async configuration(
    @Param('botId', ParseUUIDPipe) bid: string,
    @Query() q: PublicOriginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.access.source.transaction(async (m) => {
      const p = await this.access.publication(m, bid, q.origin, false);
      const b = await new ChatbotRepository(m, p.workspace_id).require(bid);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Security-Policy',
        `frame-ancestors ${[...new Set([...this.config.security.corsOrigins, ...p.origins])].join(' ')}; object-src 'none'; base-uri 'self'`,
      );
      const s = b.settings;
      return {
        id: b.id,
        version: p.version,
        available: p.enabled && b.status === 'live',
        name: s.identity.displayName || b.name,
        greeting: s.greeting,
        hasAvatar: !!s.identity.avatarId,
        widget: s.widget,
        appearance: s.appearance,
      };
    });
  }
  @Get('avatar') @RawResponse() async avatar(
    @Param('botId', ParseUUIDPipe) bid: string,
    @Query() q: PublicOriginDto,
    @Res() res: Response,
  ) {
    const content = await this.access.source.transaction(async (m) => {
      const p = await this.access.publication(m, bid, q.origin);
      const bot = await new ChatbotRepository(m, p.workspace_id).require(bid);
      const [row] = await m.query<Array<{ content: Buffer }>>(
        'SELECT content FROM chatbot_avatars WHERE id=$1 AND chatbot_id=$2',
        [bot.settings.identity.avatarId, bid],
      );
      if (!row) throw new NotFoundException('Avatar not found.');
      return row.content;
    });
    res
      .set({
        'Content-Type': 'image/webp',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(content);
  }
  @Post('sessions') session(
    @Param('botId', ParseUUIDPipe) bid: string,
    @Body() q: VisitorSessionDto,
    @Req() req: Request,
  ) {
    return this.access.session(bid, q.conversationId, q.sessionKey, q.origin, req.ip ?? 'unknown');
  }
  @Get('conversations/:conversationId') async detail(
    @Param('botId', ParseUUIDPipe) bid: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Headers('authorization') token: string,
    @Query() q: PublicHistoryDto,
  ) {
    const a = this.access.verify(token, bid, id, q.origin);
    const result = await this.conversations.detail(a, a.workspaceId, bid, id, q.beforeTurn);
    return { ...result, messages: result.messages.map(safeMessage) };
  }
  @Post('conversations/:conversationId/requests/:requestId/cancel') cancel(
    @Param('botId', ParseUUIDPipe) bid: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) rid: string,
    @Headers('authorization') token: string,
    @Query() q: PublicOriginDto,
  ) {
    const a = this.access.verify(token, bid, id, q.origin);
    return this.conversations.cancel(a, a.workspaceId, bid, id, rid);
  }
  @Post('conversations/:conversationId/messages') @RawResponse() async stream(
    @Param('botId', ParseUUIDPipe) bid: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Headers('authorization') token: string,
    @Query() q: PublicOriginDto,
    @Body() input: SendChatDto,
    @Res() res: Response,
  ) {
    const a = this.access.verify(token, bid, id, q.origin);
    await this.access.source.transaction(async (m) => {
      await this.access.limit(m, 'turn-bot:' + bid, 60);
      await this.access.limit(m, 'turn-visitor:' + a.visitorHash, 10);
    });
    return writeChatStream(res, async (signal) => {
      const claim = await this.conversations.claim(a, a.workspaceId, bid, id, input);
      return publicEvents(
        this.runtime.run(
          a,
          {
            workspaceId: a.workspaceId,
            botId: bid,
            conversationId: id,
            requestId: input.requestId,
          },
          claim,
          signal,
        ),
        claim.bot.settings.widget.errorMessage,
      );
    });
  }
}
