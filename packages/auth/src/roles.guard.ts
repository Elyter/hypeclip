import { type Role } from '@hypeclip/contracts'
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { ROLES_KEY } from './decorators.js'
import { type AuthenticatedRequest } from './request.js'

/**
 * Autorise la requête si le rôle du token fait partie de ceux de `@Roles()`. À placer après
 * JwtAuthGuard, qui fournit `request.user`. Sans `@Roles()`, la route est ouverte à tout
 * utilisateur connecté. Répond 403 si le rôle ne convient pas. Réservé à HTTP, comme JwtAuthGuard.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ])

    if (!roles || roles.length === 0) {
      return true
    }

    if (context.getType() !== 'http') {
      return false
    }

    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>()

    if (!user) {
      throw new UnauthorizedException('Token manquant')
    }

    if (!roles.includes(user.role)) {
      throw new ForbiddenException('Rôle insuffisant')
    }

    return true
  }
}
