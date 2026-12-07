import { type AuthAccess, authAccessSchema } from '@hypeclip/contracts'

import { apiBaseUrl, ApiError } from './client'

/** Le renouvellement est programmé une minute avant l'expiration de l'access token. */
export const REFRESH_MARGIN_MS = 60_000

/**
 * Délai minimal avant le renouvellement suivant : même avec une durée de vie incohérente, le front ne
 * renouvelle jamais en boucle.
 */
export const MIN_REFRESH_DELAY_MS = 30_000

/**
 * Durée maximale d'un renouvellement : il tient le verrou entre onglets, et une requête bloquée doit
 * finir en erreur pour être réessayée.
 */
export const REFRESH_TIMEOUT_MS = 10_000

/**
 * Verrou partagé entre les onglets : deux onglets ne renouvellent jamais en même temps. Ils partagent
 * le cookie : le second, servi après le premier, envoie déjà le nouveau refresh token.
 */
const REFRESH_LOCK = 'hypeclip-auth-refresh'

/** Lien de connexion : une navigation pleine page vers la gateway, qui redirige vers Twitch. */
export function loginUrl(): string {
  return `${apiBaseUrl()}/auth/twitch`
}

/**
 * Révoque la session côté gateway. Ne lève jamais : le front repasse en visiteur quoi qu'il arrive.
 *
 * Elle passe sous le verrou des renouvellements : si un onglet est en train de renouveler, elle part
 * après lui, avec le dernier refresh token du cookie.
 */
export async function logoutRequest(): Promise<void> {
  try {
    await withRefreshLock(() =>
      fetch(`${apiBaseUrl()}/auth/logout`, {
        credentials: 'include',
        method: 'POST',
        signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      }),
    )
  } catch {
    // Gateway injoignable : la session expirera d'elle-même.
  }
}

/**
 * `POST /auth/refresh` avec le cookie de session. `null` si la gateway répond 401 (pas de session) ;
 * une panne (réseau, délai dépassé, 429, 5xx) lève une erreur : la session existe peut-être encore.
 */
export function refreshAccess(): Promise<AuthAccess | null> {
  return withRefreshLock(requestRefresh)
}

/**
 * Délai avant le renouvellement suivant, compté à partir de la réception de l'access token.
 *
 * La durée de vie est lue dans le token (`exp - iat`, deux dates du serveur) : l'horloge du poste,
 * parfois décalée de plusieurs minutes ou heures, n'entre pas dans le calcul. Si le token ne se lit
 * pas, `accessTokenExpiresAt` sert de repli. Jamais moins de `MIN_REFRESH_DELAY_MS`.
 */
export function refreshDelay(access: AuthAccess, now = Date.now()): number {
  const lifetime = tokenLifetimeMs(access.accessToken)
  const delay =
    lifetime === undefined
      ? Date.parse(access.accessTokenExpiresAt) - now - REFRESH_MARGIN_MS
      : lifetime - REFRESH_MARGIN_MS

  return Math.max(MIN_REFRESH_DELAY_MS, Number.isFinite(delay) ? delay : 0)
}

async function requestRefresh(): Promise<AuthAccess | null> {
  const response = await fetch(`${apiBaseUrl()}/auth/refresh`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    method: 'POST',
    signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
  })

  if (response.status === 401) {
    return null
  }

  if (!response.ok) {
    throw new ApiError(response.status)
  }

  return authAccessSchema.parse(await response.json())
}

/** Durée de vie de l'access token (JWT) en ms, d'après ses claims `iat` et `exp`, non vérifiés. */
function tokenLifetimeMs(token: string): number | undefined {
  try {
    const payload = token.split('.', 3)[1]

    if (!payload) {
      return undefined
    }

    const claims: unknown = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')))

    if (typeof claims !== 'object' || claims === null || !('exp' in claims) || !('iat' in claims)) {
      return undefined
    }

    const { exp, iat } = claims
    const lifetime = typeof exp === 'number' && typeof iat === 'number' ? exp - iat : Number.NaN

    return lifetime > 0 ? lifetime * 1000 : undefined
  } catch {
    return undefined
  }
}

function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks as LockManager | undefined

  return locks ? locks.request(REFRESH_LOCK, task) : task()
}
