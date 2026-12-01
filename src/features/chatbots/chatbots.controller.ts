import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import type { Principal } from '../auth/interfaces/auth.types';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import { ChatbotsService } from './chatbots.service';
import { ChatbotQueryDto, CreateChatbotDto, UpdateChatbotDto } from './chatbot.dto';

@ApiTags('Chatbots')
@ApiBearerAuth()
@Authenticated()
@UseGuards(AuthOriginGuard)
@Controller({ path: 'workspaces', version: '1' })
export class ChatbotsController {
  constructor(private readonly service: ChatbotsService) {}
  @Get(':workspaceId/models') models(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.service.models(actor, workspaceId);
  }
  @Get(':workspaceId/bots') list(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: ChatbotQueryDto,
  ) {
    return this.service.list(actor, workspaceId, query);
  }
  @Post(':workspaceId/bots') create(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() input: CreateChatbotDto,
  ) {
    return this.service.create(actor, workspaceId, input);
  }
  @Get(':workspaceId/bots/:id') get(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(actor, workspaceId, id);
  }
  @Patch(':workspaceId/bots/:id') update(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: UpdateChatbotDto,
  ) {
    return this.service.update(actor, workspaceId, id, input);
  }
  @Delete(':workspaceId/bots/:id') remove(
    @CurrentUser() actor: Principal,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(actor, workspaceId, id);
  }
}
