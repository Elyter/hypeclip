import { AuthModule, JwtAuthGuard, RolesGuard } from '@hypeclip/auth'
import { type DynamicModule, Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler'

import { AuthRoutesModule } from './auth/auth-routes.module'
import { ClipsModule } from './clips/clips.module'
import { type GatewayConfig } from './config'
import { HealthController } from './health.controller'
import { MeController } from './me.controller'
import { NatsModule } from './nats/nats.module'

/** Débit autorisé par adresse IP et par route, sur toutes les routes sauf /health. */
export const RATE_LIMIT = { limit: 100, ttl: 60_000 }

@Module({})
export class AppModule {
  static forRoot(
    config: Pick<
      GatewayConfig,
      'corsOrigins' | 'frontUrl' | 'jwtPublicKeys' | 'natsUrl' | 'twitch'
    >,
  ): DynamicModule {
    return {
      controllers: [HealthController, MeController],
      imports: [
        AuthModule.forRoot({ publicKeys: config.jwtPublicKeys }),
        NatsModule.forRoot({ natsUrl: config.natsUrl }),
        ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ...RATE_LIMIT }] }),
        AuthRoutesModule.forRoot({
          corsOrigins: config.corsOrigins,
          frontUrl: config.frontUrl,
          twitch: config.twitch,
        }),
        ClipsModule,
      ],
      module: AppModule,
      // Les guards globaux passent dans l'ordre : la limite de débit d'abord, pour qu'une rafale
      // de tokens invalides soit aussi freinée ; puis le token (401), puis le rôle (403).
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }
  }
}
