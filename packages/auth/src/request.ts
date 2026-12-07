import { type AccessTokenClaims } from './tokens.js'

/** La partie de la requête HTTP lue et complétée par les guards (Express ou Fastify). */
export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>
  user?: AccessTokenClaims
}
