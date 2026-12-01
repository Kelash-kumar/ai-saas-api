import { Module } from '@nestjs/common';
import { RuntimeConfigModule } from '../../core/config/runtime-config.module';
import { ProviderRegistry } from './provider-registry.service';
import { ProviderCredentials } from './provider-credentials.service';
@Module({
  imports: [RuntimeConfigModule],
  providers: [ProviderCredentials, ProviderRegistry],
  exports: [ProviderRegistry],
})
export class ProviderRegistryModule {}
