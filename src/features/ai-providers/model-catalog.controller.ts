import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Permissions } from '../authorization/decorators/access.decorators';
import { CurrentUser } from '../auth/decorators/auth.decorators';
import type { Principal } from '../auth/interfaces/auth.types';
import { AuthOriginGuard } from '../auth/guards/origin.guard';
import { ModelCatalogService } from './model-catalog.service';
import { CreateAiModelDto, UpdateAiModelDto } from './model-catalog.dto';
import { UpdateProviderDto } from './provider-credentials.dto';
@Controller({ path: 'ai-models', version: '1' })
@UseGuards(AuthOriginGuard)
export class ModelCatalogController {
  constructor(private readonly service: ModelCatalogService) {}
  @Get('providers') @Permissions('ai_models.read') providers() {
    return this.service.providerStatus();
  }
  @Patch('providers/:provider') @Permissions('ai_providers.manage') updateProvider(
    @CurrentUser() actor: Principal,
    @Param('provider') provider: string,
    @Body() input: UpdateProviderDto,
  ) {
    return this.service.updateProvider(actor, provider, input);
  }
  @Post('providers/:provider/test') @Permissions('ai_providers.manage') testProvider(
    @CurrentUser() actor: Principal,
    @Param('provider') provider: string,
  ) {
    return this.service.testProvider(actor, provider);
  }
  @Get() @Permissions('ai_models.read') list() {
    return this.service.list();
  }
  @Post() @Permissions('ai_models.manage') create(
    @CurrentUser() actor: Principal,
    @Body() input: CreateAiModelDto,
  ) {
    return this.service.create(actor, input);
  }
  @Patch(':key') @Permissions('ai_models.manage') update(
    @CurrentUser() actor: Principal,
    @Param('key') key: string,
    @Body() input: UpdateAiModelDto,
  ) {
    return this.service.update(actor, key, input);
  }
  @Post(':key/verify') @Permissions('ai_models.manage') verify(
    @CurrentUser() actor: Principal,
    @Param('key') key: string,
  ) {
    return this.service.verify(actor, key);
  }
}
