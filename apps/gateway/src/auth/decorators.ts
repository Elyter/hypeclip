import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common'

import { type AuthenticatedRequest } from './request'
import { type Role } from './tokens'

export const IS_PUBLIC_KEY = 'hypeclip:auth:public'
export const ROLES_KEY = 'hypeclip:auth:roles'

/** Route accessible sans token : JwtAuthGuard est appliqué à toute l'application. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true)

/** Rôles autorisés sur une route ou un contrôleur, vérifiés par RolesGuard. */
export const Roles = (...roles: [Role, ...Role[]]) => SetMetadata(ROLES_KEY, roles)

/**
 * Injecte les claims du token vérifié par JwtAuthGuard : `@CurrentUser() user: AccessTokenClaims`.
 * Vaut `undefined` hors HTTP.
 */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.getType() === 'http'
    ? context.switchToHttp().getRequest<AuthenticatedRequest>().user
    : undefined,
)
