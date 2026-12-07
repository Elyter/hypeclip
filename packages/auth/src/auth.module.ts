import { type DynamicModule, Module } from '@nestjs/common'

import { AUTH_OPTIONS, type AuthOptions } from './auth-options.js'
import { JwtAuthGuard } from './jwt-auth.guard.js'
import { RolesGuard } from './roles.guard.js'

/**
 * Fournit JwtAuthGuard et RolesGuard, configurés avec les clés publiques :
 *
 *   AuthModule.forRoot({ publicKeys: readPemsFromEnv('JWT_PUBLIC_KEY').map(loadPublicKey) })
 */
@Module({})
export class AuthModule {
  static forRoot(options: AuthOptions): DynamicModule {
    return {
      exports: [AUTH_OPTIONS, JwtAuthGuard, RolesGuard],
      global: true,
      module: AuthModule,
      providers: [{ provide: AUTH_OPTIONS, useValue: options }, JwtAuthGuard, RolesGuard],
    }
  }
}
