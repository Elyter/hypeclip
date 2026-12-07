import { requestSubjects, type ResponsePayload } from '@hypeclip/contracts'
import { Controller } from '@nestjs/common'
import { MessagePattern, Payload } from '@nestjs/microservices'

import { parseRpcRequest } from '../rpc'
import { UsersService } from './users.service'

/** Requêtes NATS sur les comptes. Les sujets et leurs contrats sont dans @hypeclip/contracts. */
@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @MessagePattern(requestSubjects.userGet)
  async get(@Payload() data: unknown): Promise<ResponsePayload<'user.get'>> {
    const { userId } = parseRpcRequest(requestSubjects.userGet, data)

    return { user: await this.users.findById(userId) }
  }
}
