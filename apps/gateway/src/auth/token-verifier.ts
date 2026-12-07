import { type KeyObject } from 'node:crypto'

import { type AccessTokenClaims, InvalidTokenError, verifyAccessToken } from './tokens'

/**
 * Vérifie un access token, quel que soit le transport : HTTP (JwtAuthGuard) aujourd'hui, la
 * poignée de main WebSocket demain. Les guards ne lisent que la requête HTTP : le temps réel
 * appellera `verify` lui-même.
 *
 * Une clé publique en temps normal, la nouvelle et l'ancienne pendant une rotation. Sans clé, tout
 * token est refusé : les routes protégées répondent 401, les routes publiques restent servies.
 */
export class TokenVerifier {
  get enabled(): boolean {
    return this.publicKeys.length > 0
  }

  constructor(private readonly publicKeys: readonly KeyObject[]) {}

  verify(token: string): AccessTokenClaims {
    if (!this.enabled) {
      throw new InvalidTokenError('Aucune clé publique configurée (JWT_PUBLIC_KEY)')
    }

    return verifyAccessToken(token, this.publicKeys)
  }
}
