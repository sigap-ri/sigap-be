import { Global, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { createStorage, ObjectStorage } from './object-storage';

@Global()
@Module({
  providers: [{ provide: ObjectStorage, inject: [ENV], useFactory: (env: Env) => createStorage(env) }],
  exports: [ObjectStorage],
})
export class StorageModule {}
