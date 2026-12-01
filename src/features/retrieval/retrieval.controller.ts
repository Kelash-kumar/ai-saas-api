import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import type { Principal } from '../auth/interfaces/auth.types';
import { RetrievalService } from './retrieval.service';
import { SearchKnowledgeDto } from './retrieval.dto';
@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces/:workspaceId/bots/:botId/retrieval', version: '1' })
export class RetrievalController {
  constructor(private readonly service: RetrievalService) {}
  @Post('search') search(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('botId', ParseUUIDPipe) botId: string,
    @Body() input: SearchKnowledgeDto,
  ) {
    return this.service.preview(actor, workspaceId, botId, input);
  }
  @Get('citations/:citationId') citation(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('botId', ParseUUIDPipe) botId: string,
    @Param('citationId') citationId: string,
  ) {
    return this.service.citation(actor, workspaceId, botId, citationId);
  }
}
