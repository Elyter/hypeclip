import { type User } from '@hypeclip/contracts'
import { RpcException } from '@nestjs/microservices'
import { Test } from '@nestjs/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { UsersController } from './users.controller'
import { UsersService } from './users.service'

const user: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}

describe('UsersController', () => {
  const findById = vi.fn<(id: string) => Promise<null | User>>()
  let controller: UsersController

  beforeEach(async () => {
    findById.mockReset()
    const moduleRef = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [{ provide: UsersService, useValue: { findById } }],
    }).compile()
    controller = moduleRef.get(UsersController)
  })

  it('user.get renvoie le compte demandé', async () => {
    findById.mockResolvedValue(user)

    await expect(controller.get({ userId: user.id })).resolves.toEqual({ user })
    expect(findById).toHaveBeenCalledWith(user.id)
  })

  it('user.get renvoie null pour un compte inconnu', async () => {
    findById.mockResolvedValue(null)

    await expect(controller.get({ userId: user.id })).resolves.toEqual({ user: null })
  })

  it('user.get refuse une requête hors contrat, sans interroger la base', async () => {
    await expect(controller.get({ userId: 'pas-un-uuid' })).rejects.toBeInstanceOf(RpcException)
    expect(findById).not.toHaveBeenCalled()
  })

  it("user.get détaille l'erreur de validation", async () => {
    const error = await controller.get({}).catch((error_: unknown) => error_)

    expect(error).toBeInstanceOf(RpcException)
    expect((error as RpcException).getError()).toMatchObject({
      code: 'INVALID_REQUEST',
      issues: [{ path: 'userId' }],
      subject: 'user.get',
    })
  })
})
