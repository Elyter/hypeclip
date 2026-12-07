import { type DynamicModule, Module } from '@nestjs/common'

import { USER_SERVICE_CONFIG, type UserServiceConfig } from './config'

/** Fournit la configuration, lue une fois au démarrage, à tous les modules. */
@Module({})
export class ConfigModule {
  static forRoot(config: UserServiceConfig): DynamicModule {
    return {
      exports: [USER_SERVICE_CONFIG],
      global: true,
      module: ConfigModule,
      providers: [{ provide: USER_SERVICE_CONFIG, useValue: config }],
    }
  }
}
