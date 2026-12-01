import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { ModelCatalogService } from './model-catalog.service';
import { ModelCatalogController } from './model-catalog.controller';
import { ModelCatalogReader } from './model-catalog-reader';
import { ProviderRegistryModule } from './provider-registry.module';
@Module({
  imports: [AuthorizationModule, ProviderRegistryModule],
  providers: [ModelCatalogService, ModelCatalogReader],
  controllers: [ModelCatalogController],
  exports: [ModelCatalogService, ModelCatalogReader],
})
export class ModelCatalogModule {}
