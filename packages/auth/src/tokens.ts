import { roleSchema } from '@hypeclip/contracts'
import jwt from 'jsonwebtoken'
import { type KeyObject } from 'node:crypto'
import { z } from 'zod'

/** Seul algorithme accepté : signature RSA, la gateway n'a que la clé publique. */
export const JWT_ALGORITHM = 'RS256'
export const JWT_ISSUER = 'hypeclip-user-service'
export const JWT_AUDIENCE = 'hypeclip'
/** Durée de vie d'un access token : 15 min (US1), renouvelé par le refresh token. */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60

/** Ce que porte un access token, en plus des champs standards (iss, aud, iat, exp). */
export const accessTokenClaimsSchema = z.object({
  role: roleSchema,
  sub: z.uuid(),
})

export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>

/** Le token est absent, mal formé, expiré, mal signé ou ne respecte pas le contrat. */
export class InvalidTokenError extends Error {
  override name = 'InvalidTokenError'
}

/** Signe un access token. Appelé par `user-service`, seul détenteur de la clé privée. */
export function signAccessToken(
  claims: AccessTokenClaims,
  privateKey: KeyObject,
  options: { expiresInSeconds?: number } = {},
): string {
  const { role, sub } = accessTokenClaimsSchema.parse(claims)

  return jwt.sign({ role }, privateKey, {
    algorithm: JWT_ALGORITHM,
    audience: JWT_AUDIENCE,
    expiresIn: options.expiresInSeconds ?? ACCESS_TOKEN_TTL_SECONDS,
    issuer: JWT_ISSUER,
    subject: sub,
  })
}

/** Vérifie un access token avec la clé publique et renvoie ses claims. Lève InvalidTokenError sinon. */
export function verifyAccessToken(token: string, publicKey: KeyObject): AccessTokenClaims {
  let payload: unknown

  try {
    payload = jwt.verify(token, publicKey, {
      // Liste fermée : empêche un token `alg: none` ou HS256 signé avec la clé publique.
      algorithms: [JWT_ALGORITHM],
      audience: JWT_AUDIENCE,
      issuer: JWT_ISSUER,
    })
  } catch (error) {
    throw new InvalidTokenError('Token invalide', { cause: error })
  }

  const result = accessTokenClaimsSchema.safeParse(payload)

  if (!result.success) {
    throw new InvalidTokenError('Claims du token invalides', { cause: result.error })
  }

  return result.data
}
