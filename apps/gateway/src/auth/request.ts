import { type AccessTokenClaims } from './tokens'

/** La partie de la requête HTTP lue et complétée par les guards. */
export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>
  user?: AccessTokenClaims
}
