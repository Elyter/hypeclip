import { z } from 'zod'

import { timestampSchema } from './common.js'
import { userSchema } from './user.js'

/** Code d'autorisation OAuth renvoyé par Twitch au callback, à échanger une seule fois. */
export const authCodeSchema = z.string().min(1).max(512)

/** Refresh token opaque : 32 octets aléatoires en base64url, sans padding (43 caractères). */
export const refreshTokenSchema = z.string().regex(/^[\w-]{43}$/)

/** Une session ouverte ou renouvelée par `user-service`. */
export const authSessionSchema = z.object({
  /** Access token RS256 de 15 min (voir @hypeclip/auth). */
  accessToken: z.string().min(1),
  accessTokenExpiresAt: timestampSchema,
  /** À usage unique : chaque renouvellement en émet un nouveau. */
  refreshToken: refreshTokenSchema,
  refreshTokenExpiresAt: timestampSchema,
  user: userSchema,
})

export type AuthSession = z.infer<typeof authSessionSchema>

/**
 * Ce que la gateway renvoie au front sur `POST /auth/refresh` : la session sans le refresh token,
 * qui voyage dans un cookie `httpOnly`.
 */
export const authAccessSchema = authSessionSchema.omit({
  refreshToken: true,
  refreshTokenExpiresAt: true,
})

export type AuthAccess = z.infer<typeof authAccessSchema>

/** Requête `auth.login` : le code reçu par la gateway au retour de Twitch. */
export const authLoginRequestSchema = z.object({ code: authCodeSchema })

export type AuthLoginRequest = z.infer<typeof authLoginRequestSchema>

/** Requête `auth.refresh` : le refresh token lu dans le cookie. */
export const authRefreshRequestSchema = z.object({ refreshToken: refreshTokenSchema })

export type AuthRefreshRequest = z.infer<typeof authRefreshRequestSchema>

/** Requête `auth.logout` : le refresh token dont la session est à révoquer. */
export const authLogoutRequestSchema = z.object({ refreshToken: refreshTokenSchema })

export type AuthLogoutRequest = z.infer<typeof authLogoutRequestSchema>

/**
 * Réponse à `auth.login` et `auth.refresh`. `session` vaut `null` si Twitch refuse le code, ou si le
 * refresh token est inconnu, expiré, révoqué ou réutilisé : la gateway répond alors 401.
 */
export const authSessionResponseSchema = z.object({ session: authSessionSchema.nullable() })

export type AuthSessionResponse = z.infer<typeof authSessionResponseSchema>

/** Réponse à `auth.logout` : `revoked` vaut `false` si la session était déjà révoquée ou inconnue. */
export const authLogoutResponseSchema = z.object({ revoked: z.boolean() })

export type AuthLogoutResponse = z.infer<typeof authLogoutResponseSchema>
