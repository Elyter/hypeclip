import { type AccessTokenClaims, signAccessToken } from '@hypeclip/auth'
import { Inject, Injectable } from '@nestjs/common'

import { USER_SERVICE_CONFIG, type UserServiceConfig } from '../config'

/**
 * Émet les access tokens RS256. user-service est le seul à détenir la clé privée ; la gateway
 * les vérifie avec la clé publique (JwtAuthGuard de @hypeclip/auth).
 */
@Injectable()
export class TokenService {
  constructor(@Inject(USER_SERVICE_CONFIG) private readonly config: UserServiceConfig) {}

  issueAccessToken(claims: AccessTokenClaims): string {
    return signAccessToken(claims, this.config.jwtPrivateKey)
  }
}
