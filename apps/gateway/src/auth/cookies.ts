import { type CookieOptions } from 'express'

/** Cookie du refresh token : envoyé seulement aux routes /auth, illisible par le JavaScript du front. */
export const REFRESH_COOKIE = 'hc_refresh'
export const REFRESH_COOKIE_PATH = '/auth'

/** Cookie du `state` OAuth : le temps d'un aller-retour sur Twitch. */
export const STATE_COOKIE = 'hc_oauth_state'
export const STATE_COOKIE_PATH = '/auth/twitch'
export const STATE_COOKIE_MAX_AGE_MS = 10 * 60 * 1000

/**
 * Attributs communs : `httpOnly`, et `SameSite=Lax`, qui bloque le cookie sur un `POST` venu d'un
 * autre site (pas de jeton CSRF en plus : front et gateway sont sur le même site, docs/auth.md).
 * `Secure` dès que la gateway est servie en https.
 */
export function cookieOptions(path: string, secure: boolean): CookieOptions {
  return { httpOnly: true, path, sameSite: 'lax', secure }
}

/** La valeur du cookie `name` dans l'en-tête `Cookie`, ou `undefined`. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const separator = part.indexOf('=')

    if (separator !== -1 && part.slice(0, separator).trim() === name) {
      const value = part.slice(separator + 1).trim()

      try {
        return decodeURIComponent(value)
      } catch {
        return undefined
      }
    }
  }

  return undefined
}
