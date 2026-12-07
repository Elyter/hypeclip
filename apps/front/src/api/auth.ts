import { type AuthAccess, authAccessSchema } from '@hypeclip/contracts'

import { apiBaseUrl, ApiError } from './client'

/** Le renouvellement est programmé une minute avant l'expiration de l'access token. */
export const REFRESH_MARGIN_MS = 60_000

/**
 * Verrou partagé entre les onglets : deux onglets ne renouvellent jamais en même temps. Ils partagent
 * le cookie : le second, servi après le premier, envoie déjà le nouveau refresh token.
 */
const REFRESH_LOCK = 'hypeclip-auth-refresh'

/** Lien de connexion : une navigation pleine page vers la gateway, qui redirige vers Twitch. */
export function loginUrl(): string {
  return `${apiBaseUrl()}/auth/twitch`
}

/** Révoque la session côté gateway. Ne lève jamais : le front repasse en visiteur quoi qu'il arrive. */
export async function logoutRequest(): Promise<void> {
  try {
    await fetch(`${apiBaseUrl()}/auth/logout`, { credentials: 'include', method: 'POST' })
  } catch {
    // Gateway injoignable : la session expirera d'elle-même.
  }
}

/** `POST /auth/refresh` avec le cookie de session. `null` si la gateway répond 401 (pas de session). */
export function refreshAccess(): Promise<AuthAccess | null> {
  const locks = globalThis.navigator?.locks as LockManager | undefined

  return locks ? locks.request(REFRESH_LOCK, requestRefresh) : requestRefresh()
}

async function requestRefresh(): Promise<AuthAccess | null> {
  const response = await fetch(`${apiBaseUrl()}/auth/refresh`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    method: 'POST',
  })

  if (response.status === 401) {
    return null
  }

  if (!response.ok) {
    throw new ApiError(response.status)
  }

  return authAccessSchema.parse(await response.json())
}
