import { type AuthSession } from '@hypeclip/contracts'
import { Injectable } from '@nestjs/common'

import { SessionService } from '../sessions/session.service'
import { TwitchOAuthClient } from '../twitch/twitch-oauth.client'
import { UsersService } from '../users/users.service'

/** Connexion avec Twitch (US1) : du code OAuth relayé par la gateway jusqu'à la session. */
@Injectable()
export class AuthService {
  constructor(
    private readonly twitch: TwitchOAuthClient,
    private readonly users: UsersService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Échange le code, lit le compte Twitch, crée ou met à jour le compte Hypeclip et ouvre une
   * session. `null` si Twitch refuse le code. Une panne de Twitch remonte en TwitchOAuthError.
   */
  async login(code: string): Promise<AuthSession | null> {
    const twitchToken = await this.twitch.exchangeCode(code)

    if (!twitchToken) {
      return null
    }

    const identity = await this.twitch.getUser(twitchToken)
    // Hypeclip n'agit pas au nom de l'utilisateur sur Twitch : le token est révoqué tout de suite,
    // sans attendre la réponse (revoke ne lève jamais).
    void this.twitch.revoke(twitchToken)
    const user = await this.users.upsertFromTwitch(identity)

    return this.sessions.open(user)
  }
}
