import { ACCESS_TOKEN_TTL_SECONDS } from '@hypeclip/auth'
import { type AuthSession, type User } from '@hypeclip/contracts'
import { Injectable, Logger } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { TokenService } from '../tokens/token.service'
import { UsersService } from '../users/users.service'
import { generateRefreshToken, hashRefreshToken, REFRESH_TOKEN_TTL_MS } from './refresh-token'
import { RefreshTokenStore, type StoredRefreshToken } from './refresh-token.store'

/**
 * Sessions : un access token RS256 de 15 min et un refresh token à usage unique. Les refresh
 * tokens d'une même connexion forment une famille, révoquée d'un bloc à la déconnexion ou quand
 * un token déjà utilisé revient hors du délai de grâce (docs/auth.md).
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name)

  constructor(
    private readonly store: RefreshTokenStore,
    private readonly users: UsersService,
    private readonly tokens: TokenService,
  ) {}

  /**
   * Révoque la famille du token, dès qu'il est connu, même déjà utilisé ou révoqué : se déconnecter
   * avec un token écarté coupe aussi celui qui détient le dernier. `true` si au moins un token a
   * été révoqué.
   */
  async logout(refreshToken: string): Promise<boolean> {
    return (await this.store.revokeFamilyOf(hashRefreshToken(refreshToken))) > 0
  }

  /** Ouvre une session pour un utilisateur qui vient de se connecter : une nouvelle famille. */
  async open(user: User): Promise<AuthSession> {
    const refreshToken = generateRefreshToken()
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS)

    await this.store.create({
      expiresAt,
      familyId: randomUUID(),
      tokenHash: hashRefreshToken(refreshToken),
      userId: user.id,
    })

    return this.session(user, refreshToken, expiresAt)
  }

  /** Renouvelle la session. `null` si le token est inconnu, expiré, révoqué ou réutilisé. */
  async refresh(refreshToken: string): Promise<AuthSession | null> {
    const next = generateRefreshToken()
    const renewal = await this.store.renew(hashRefreshToken(refreshToken), hashRefreshToken(next))

    if (renewal.decision === 'invalid') {
      return null
    }

    if (renewal.decision === 'reuse') {
      const { familyId, userId } = renewal.presented
      this.logger.warn(`Refresh token réutilisé : famille ${familyId} du compte ${userId} révoquée`)

      return null
    }

    return this.sessionFor(renewal.issued, next)
  }

  private session(user: User, refreshToken: string, refreshTokenExpiresAt: Date): AuthSession {
    return {
      accessToken: this.tokens.issueAccessToken({ role: user.role, sub: user.id }),
      accessTokenExpiresAt: new Date(Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
      user,
    }
  }

  /** Relit le compte (son rôle actuel) pour signer l'access token. `null` si le compte a disparu. */
  private async sessionFor(
    token: StoredRefreshToken,
    refreshToken: string,
  ): Promise<AuthSession | null> {
    const user = await this.users.findById(token.userId)

    return user ? this.session(user, refreshToken, token.expiresAt) : null
  }
}
