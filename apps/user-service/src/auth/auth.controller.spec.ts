import { type AuthSession, type User } from '@hypeclip/contracts'
import { RpcException } from '@nestjs/microservices'
import { Test } from '@nestjs/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SessionService } from '../sessions/session.service'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'

const REFRESH_TOKEN = 'q7ZAxk2nN5fQ-yZ0bU3c_'.padEnd(43, 'x')
const USER: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}
const SESSION: AuthSession = {
  accessToken: 'eyJhbGciOiJSUzI1NiJ9.eyJyb2xlIjoidmlld2VyIn0.c2lnbmF0dXJl',
  accessTokenExpiresAt: '2026-12-07T12:15:00.000Z',
  refreshToken: REFRESH_TOKEN,
  refreshTokenExpiresAt: '2027-01-06T12:00:00.000Z',
  user: USER,
}

describe('AuthController', () => {
  const login = vi.fn<(code: string) => Promise<AuthSession | null>>()
  const refresh = vi.fn<(token: string) => Promise<AuthSession | null>>()
  const logout = vi.fn<(token: string) => Promise<boolean>>()
  let controller: AuthController

  beforeEach(async () => {
    vi.resetAllMocks()
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: { login } },
        { provide: SessionService, useValue: { logout, refresh } },
      ],
    }).compile()
    controller = moduleRef.get(AuthController)
  })

  it('auth.login renvoie la session ouverte avec le code', async () => {
    login.mockResolvedValue(SESSION)

    await expect(controller.login({ code: 'abc' })).resolves.toEqual({ session: SESSION })
    expect(login).toHaveBeenCalledWith('abc')
  })

  it('auth.login : code refusé → { session: null }', async () => {
    login.mockResolvedValue(null)

    await expect(controller.login({ code: 'abc' })).resolves.toEqual({ session: null })
  })

  it('auth.refresh renvoie la session renouvelée', async () => {
    refresh.mockResolvedValue(SESSION)

    await expect(controller.refresh({ refreshToken: REFRESH_TOKEN })).resolves.toEqual({
      session: SESSION,
    })
    expect(refresh).toHaveBeenCalledWith(REFRESH_TOKEN)
  })

  it('auth.refresh refuse un token hors format sans interroger la base', async () => {
    const error = await controller
      .refresh({ refreshToken: 'trop-court' })
      .catch((error_: unknown) => error_)

    expect(error).toBeInstanceOf(RpcException)
    expect((error as RpcException).getError()).toMatchObject({
      code: 'INVALID_REQUEST',
      subject: 'auth.refresh',
    })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('auth.logout renvoie si une session a été révoquée', async () => {
    logout.mockResolvedValue(true)

    await expect(controller.logout({ refreshToken: REFRESH_TOKEN })).resolves.toEqual({
      revoked: true,
    })
  })

  it('auth.login refuse un code vide sans appeler Twitch', async () => {
    await expect(controller.login({ code: '' })).rejects.toBeInstanceOf(RpcException)
    expect(login).not.toHaveBeenCalled()
  })
})
