import { requestSubjects, type ResponsePayload } from '@hypeclip/contracts'
import { Controller } from '@nestjs/common'
import { MessagePattern, Payload } from '@nestjs/microservices'

import { parseRpcRequest } from '../rpc'
import { SessionService } from '../sessions/session.service'
import { AuthService } from './auth.service'

/** Requêtes NATS de connexion, appelées par la gateway (docs/auth.md). */
@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @MessagePattern(requestSubjects.authLogin)
  async login(@Payload() data: unknown): Promise<ResponsePayload<'auth.login'>> {
    const { code } = parseRpcRequest(requestSubjects.authLogin, data)

    return { session: await this.auth.login(code) }
  }

  @MessagePattern(requestSubjects.authLogout)
  async logout(@Payload() data: unknown): Promise<ResponsePayload<'auth.logout'>> {
    const { refreshToken } = parseRpcRequest(requestSubjects.authLogout, data)

    return { revoked: await this.sessions.logout(refreshToken) }
  }

  @MessagePattern(requestSubjects.authRefresh)
  async refresh(@Payload() data: unknown): Promise<ResponsePayload<'auth.refresh'>> {
    const { refreshToken } = parseRpcRequest(requestSubjects.authRefresh, data)

    return { session: await this.sessions.refresh(refreshToken) }
  }
}
