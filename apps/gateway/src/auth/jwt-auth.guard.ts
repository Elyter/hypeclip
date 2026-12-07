import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'

import { IS_PUBLIC_KEY } from './decorators'
import { type AuthenticatedRequest } from './request'
import { TokenVerifier } from './token-verifier'
import { InvalidTokenError } from './tokens'

// Le schéma est insensible à la casse (RFC 7235, section 2.1).
const BEARER = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i

/**
 * Vérifie l'access token de l'en-tête `Authorization: Bearer <jwt>` et place ses claims dans
 * `request.user`. Répond 401 si le token manque ou est invalide, sauf sur une route `@Public()`.
 *
 * Réservé à HTTP : dans un autre contexte (WebSocket), il refuse sans lire de token. Le guard est
 * global, donc il s'applique aussi à un gateway WebSocket : celui-ci se marque `@Public()` et
 * vérifie le token lui-même à la poignée de main, avec TokenVerifier.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly verifier: TokenVerifier,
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

    // Refus propre (403 ou WsException selon le transport) plutôt qu'une TypeError sur un socket.
    if (context.getType() !== 'http') {
      return false
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>()
    const header = request.headers.authorization
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined

    if (!token) {
      throw new UnauthorizedException('Token manquant')
    }

    try {
      request.user = this.verifier.verify(token)
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        throw new UnauthorizedException('Token invalide')
      }

      throw error
    }

    return true
  }
}
