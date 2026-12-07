import { type AuthSession, type User } from '@hypeclip/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type SessionService } from '../sessions/session.service'
import {
  type TwitchIdentity,
  type TwitchOAuthClient,
  TwitchOAuthError,
} from '../twitch/twitch-oauth.client'
import { type UsersService } from '../users/users.service'
import { AuthService } from './auth.service'

const CODE = 'gulfwdmys5lsm6qyz4xiz9q32l10'
const IDENTITY: TwitchIdentity = {
  displayName: 'Some_Streamer',
  id: '1234',
  login: 'some_streamer',
}
const USER: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}
const SESSION = { user: USER } as AuthSession

describe('AuthService.login', () => {
  const twitch = {
    exchangeCode: vi.fn<(code: string) => Promise<null | string>>(),
    getUser: vi.fn<(token: string) => Promise<TwitchIdentity>>(),
    revoke: vi.fn<(token: string) => Promise<void>>(),
  }
  const users = { upsertFromTwitch: vi.fn<(identity: TwitchIdentity) => Promise<User>>() }
  const sessions = { open: vi.fn<(user: User) => Promise<AuthSession>>() }
  const service = new AuthService(
    twitch as unknown as TwitchOAuthClient,
    users as unknown as UsersService,
    sessions as unknown as SessionService,
  )

  beforeEach(() => {
    vi.resetAllMocks()
    twitch.exchangeCode.mockResolvedValue('twitch-user-token')
    twitch.getUser.mockResolvedValue(IDENTITY)
    twitch.revoke.mockResolvedValue()
    users.upsertFromTwitch.mockResolvedValue(USER)
    sessions.open.mockResolvedValue(SESSION)
  })

  it('code refusé par Twitch → null, aucun compte créé', async () => {
    twitch.exchangeCode.mockResolvedValue(null)

    await expect(service.login(CODE)).resolves.toBeNull()
    expect(users.upsertFromTwitch).not.toHaveBeenCalled()
    expect(sessions.open).not.toHaveBeenCalled()
  })

  it('crée ou met à jour le compte Twitch puis ouvre une session', async () => {
    await expect(service.login(CODE)).resolves.toBe(SESSION)

    expect(twitch.exchangeCode).toHaveBeenCalledWith(CODE)
    expect(twitch.getUser).toHaveBeenCalledWith('twitch-user-token')
    expect(users.upsertFromTwitch).toHaveBeenCalledWith(IDENTITY)
    expect(sessions.open).toHaveBeenCalledWith(USER)
  })

  it('révoque le token Twitch sans attendre la réponse', async () => {
    twitch.revoke.mockReturnValue(new Promise(() => {}))

    await expect(service.login(CODE)).resolves.toBe(SESSION)
    expect(twitch.revoke).toHaveBeenCalledWith('twitch-user-token')
  })

  it("Twitch en panne → l'erreur remonte, sans compte ni session", async () => {
    twitch.getUser.mockRejectedValue(new TwitchOAuthError(503, 'Twitch injoignable'))

    await expect(service.login(CODE)).rejects.toMatchObject({ status: 503 })
    expect(sessions.open).not.toHaveBeenCalled()
  })
})
