import { type DynamicModule, Module } from '@nestjs/common'
import { type KeyObject } from 'node:crypto'

import { JwtAuthGuard } from './jwt-auth.guard'
import { MeController } from './me.controller'
import { RolesGuard } from './roles.guard'
import { TokenVerifier } from './token-verifier'

/**
 * Vérification des JWT émis par user-service, avec la clé publique RS256. Temporaire : sera
 * remplacé par AuthModule de @hypeclip/auth (PR #35), dont il reprend l'API.
 */
@Module({})
export class AuthModule {
  static forRoot(options: { publicKeys: readonly KeyObject[] }): DynamicModule {
    return {
      controllers: [MeController],
      exports: [TokenVerifier, JwtAuthGuard, RolesGuard],
      global: true,
      module: AuthModule,
      providers: [
        { provide: TokenVerifier, useValue: new TokenVerifier(options.publicKeys) },
        JwtAuthGuard,
        RolesGuard,
      ],
    }
  }
}
