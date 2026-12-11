import { type DynamicModule, Module } from '@nestjs/common'

import { AUTH_HTTP_CONFIG, type AuthHttpConfig } from './auth-http.config'
import { AuthController } from './auth.controller'

/** Routes /auth de la connexion avec Twitch (US1). */
@Module({})
export class AuthRoutesModule {
  static forRoot(config: AuthHttpConfig): DynamicModule {
    return {
      controllers: [AuthController],
      module: AuthRoutesModule,
      providers: [{ provide: AUTH_HTTP_CONFIG, useValue: config }],
    }
  }
}
