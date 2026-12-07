import { Module } from '@nestjs/common'

import { PrismaModule } from '../prisma/prisma.module'
import { RefreshTokenStore } from '../sessions/refresh-token.store'
import { SessionService } from '../sessions/session.service'
import { TokensModule } from '../tokens/tokens.module'
import { TWITCH_FETCH, TwitchOAuthClient } from '../twitch/twitch-oauth.client'
import { UsersModule } from '../users/users.module'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'

/** Connexion avec Twitch et sessions (US1). */
@Module({
  controllers: [AuthController],
  imports: [PrismaModule, TokensModule, UsersModule],
  providers: [
    AuthService,
    RefreshTokenStore,
    SessionService,
    TwitchOAuthClient,
    { provide: TWITCH_FETCH, useValue: globalThis.fetch.bind(globalThis) },
  ],
})
export class AuthModule {}
