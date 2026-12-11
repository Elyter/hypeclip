import { createHash, randomBytes } from 'node:crypto'

/** Durée de vie d'un refresh token : 30 jours après son émission, renouvelée à chaque rotation. */
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Délai de grâce : un token remplacé il y a moins de 30 s, dont le remplaçant n'a pas encore servi,
 * reçoit un nouveau token au lieu de révoquer la famille. Couvre F5 pendant un renouvellement, deux
 * onglets, ou une gateway qui abandonne avant la réponse (docs/auth.md).
 */
export const REFRESH_GRACE_MS = 30_000

/**
 * - `rotate` : token actif, à remplacer ;
 * - `grace` : token tout juste remplacé, rejoué dans le délai de grâce ;
 * - `reuse` : token déjà utilisé (ou écarté) hors délai de grâce : probablement volé, la famille est
 *   révoquée ;
 * - `invalid` : token inconnu, expiré ou révoqué.
 */
export type RefreshDecision = 'grace' | 'invalid' | 'reuse' | 'rotate'

/** Ce que la règle de renouvellement lit d'un token stocké. */
export interface TokenState {
  expiresAt: Date
  revokedAt: Date | null
  usedAt: Date | null
}

/** Que faire d'un refresh token présenté à `now`, connaissant son remplaçant éventuel. */
export function decideRefresh(
  token: null | TokenState,
  successor: null | TokenState,
  now: Date,
): RefreshDecision {
  if (!token || !isLive(token, now)) {
    return 'invalid'
  }

  if (!token.usedAt) {
    return 'rotate'
  }

  const withinGrace = now.getTime() - token.usedAt.getTime() < REFRESH_GRACE_MS

  return withinGrace && successor && isLive(successor, now) && !successor.usedAt ? 'grace' : 'reuse'
}

/** 32 octets aléatoires en base64url : 43 caractères, 256 bits d'entropie. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Empreinte SHA-256 (hex) stockée à la place du token. Un hachage lent (bcrypt) est inutile : le
 * token a 256 bits d'entropie, il ne se devine pas.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Ni révoqué, ni expiré. */
function isLive(token: TokenState, now: Date): boolean {
  return !token.revokedAt && token.expiresAt.getTime() > now.getTime()
}
