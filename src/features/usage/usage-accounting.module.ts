import { Module } from '@nestjs/common';
import { RuntimeConfigModule } from '../../core/config/runtime-config.module';
import { UsageAccounting } from './usage-accounting.service';
@Module({
  imports: [RuntimeConfigModule],
  providers: [UsageAccounting],
  exports: [UsageAccounting],
})
export class UsageAccountingModule {}
