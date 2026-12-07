import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { AUTH_OPTIONS, type AuthOptions } from './auth-options.js'
import { IS_PUBLIC_KEY } from './decorators.js'
import { type AuthenticatedRequest } from './request.js'
import { InvalidTokenError, verifyAccessToken } from './tokens.js'

const BEARER = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/

/**
 * Vérifie l'access token de l'en-tête `Authorization: Bearer <jwt>` et place ses claims dans
 * `request.user`. Répond 401 si le token manque ou est invalide, sauf sur une route `@Public()`.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(AUTH_OPTIONS) private readonly options: AuthOptions,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])

    if (isPublic) {
      return true
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const header = request.headers.authorization
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined

    if (!token) {
      throw new UnauthorizedException('Token manquant')
    }

    try {
      request.user = verifyAccessToken(token, this.options.publicKey)
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        throw new UnauthorizedException('Token invalide')
      }

      throw error
    }

    return true
  }
}
