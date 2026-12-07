export type { AuthOptions } from './auth-options.js'
export { AUTH_OPTIONS } from './auth-options.js'
export { AuthModule } from './auth.module.js'
export { CurrentUser, IS_PUBLIC_KEY, Public, Roles, ROLES_KEY } from './decorators.js'
export { JwtAuthGuard } from './jwt-auth.guard.js'
export { keyId, loadPrivateKey, loadPublicKey, readPemFromEnv, readPemsFromEnv } from './keys.js'
export type { AuthenticatedRequest } from './request.js'
export { RolesGuard } from './roles.guard.js'
export type { AccessTokenClaims } from './tokens.js'
export {
  ACCESS_TOKEN_TTL_SECONDS,
  accessTokenClaimsSchema,
  InvalidTokenError,
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER,
  signAccessToken,
  verifyAccessToken,
} from './tokens.js'
