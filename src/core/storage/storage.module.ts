import { Module } from '@nestjs/common';
import { RuntimeConfigModule } from '../config/runtime-config.module';
import { LocalObjectStorage } from './local-object-storage';
import { OBJECT_STORAGE } from './object-storage.port';

@Module({
  imports: [RuntimeConfigModule],
  providers: [LocalObjectStorage, { provide: OBJECT_STORAGE, useExisting: LocalObjectStorage }],
  exports: [LocalObjectStorage, OBJECT_STORAGE],
})
export class StorageModule {}
