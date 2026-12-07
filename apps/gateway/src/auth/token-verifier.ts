import { type KeyObject } from 'node:crypto'

import { type AccessTokenClaims, InvalidTokenError, verifyAccessToken } from './tokens'

/**
 * Vérifie un access token, quel que soit le transport : HTTP (JwtAuthGuard) aujourd'hui, la
 * poignée de main WebSocket demain. Les guards lisent l'en-tête d'une requête HTTP et ne
 * s'appliquent pas à un WebSocket : le temps réel appellera `verify` lui-même.
 *
 * Sans clé publique, tout token est refusé : les routes protégées répondent 401, les routes
 * publiques restent servies.
 */
export class TokenVerifier {
  get enabled(): boolean {
    return this.publicKey !== undefined
  }

  constructor(private readonly publicKey: KeyObject | undefined) {}

  verify(token: string): AccessTokenClaims {
    if (!this.publicKey) {
      throw new InvalidTokenError('Aucune clé publique configurée (JWT_PUBLIC_KEY)')
    }

    return verifyAccessToken(token, this.publicKey)
  }
}
