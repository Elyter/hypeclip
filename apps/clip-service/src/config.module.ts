import { type DynamicModule, Module } from '@nestjs/common'

import { CLIP_SERVICE_CONFIG, type ClipServiceConfig } from './config'

/** Fournit la configuration, lue une fois au démarrage, à tous les modules. */
@Module({})
export class ConfigModule {
  static forRoot(config: ClipServiceConfig): DynamicModule {
    return {
      exports: [CLIP_SERVICE_CONFIG],
      global: true,
      module: ConfigModule,
      providers: [{ provide: CLIP_SERVICE_CONFIG, useValue: config }],
    }
  }
}
