import { type AuthAccess } from '@hypeclip/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { logoutRequest, MIN_REFRESH_DELAY_MS, refreshDelay } from './auth'

const NOW = Date.parse('2026-12-07T12:00:00.000Z')

/** Un JWT non signé avec ces claims : seule la charge utile compte pour le front. */
const jwt = (claims: object) =>
  ['eyJhbGciOiJSUzI1NiJ9', btoa(JSON.stringify(claims)).replaceAll('=', ''), 'c2ln'].join('.')

const access = (accessToken: string, expiresAt: number): AuthAccess => ({
  accessToken,
  accessTokenExpiresAt: new Date(expiresAt).toISOString(),
  user: {
    createdAt: '2026-12-07T09:30:00.000Z',
    displayName: 'Some_Streamer',
    id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
    login: 'some_streamer',
    role: 'viewer',
    twitchId: '1234',
  },
})

describe('refreshDelay', () => {
  it('renouvelle une minute avant la fin de la durée de vie lue dans le token (exp - iat)', () => {
    const token = jwt({ exp: 1_000_900, iat: 1_000_000 })

    expect(refreshDelay(access(token, NOW + 15 * 60_000), NOW)).toBe(14 * 60_000)
  })

  it("ne dépend pas de l'horloge du poste : une horloge en avance de 20 min ne change rien", () => {
    const token = jwt({ exp: 1_000_900, iat: 1_000_000 })
    // Vu du poste, le token a expiré il y a 5 min.
    const expiresAt = NOW - 5 * 60_000

    expect(refreshDelay(access(token, expiresAt), NOW)).toBe(14 * 60_000)
  })

  it('se rabat sur accessTokenExpiresAt quand le token ne se lit pas', () => {
    expect(refreshDelay(access('opaque', NOW + 15 * 60_000), NOW)).toBe(14 * 60_000)
    expect(refreshDelay(access(jwt({ role: 'viewer' }), NOW + 10 * 60_000), NOW)).toBe(9 * 60_000)
    expect(refreshDelay(access('a.%%%.c', NOW + 10 * 60_000), NOW)).toBe(9 * 60_000)
  })

  it('ne descend jamais sous le plancher, même avec une date déjà passée', () => {
    expect(refreshDelay(access('opaque', NOW - 60 * 60_000), NOW)).toBe(MIN_REFRESH_DELAY_MS)
    expect(refreshDelay(access(jwt({ exp: 10, iat: 10 }), NOW - 60_000), NOW)).toBe(
      MIN_REFRESH_DELAY_MS,
    )
  })
})

describe('logoutRequest', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('passe sous le verrou des renouvellements, pour partir avec le dernier cookie', async () => {
    const order: string[] = []
    const request = vi.fn(async (_name: string, task: () => Promise<unknown>) => {
      order.push('lock')

      return task()
    })
    vi.stubGlobal('navigator', { locks: { request } })
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        order.push('fetch')

        return Promise.resolve(new Response(null, { status: 204 }))
      }),
    )

    await logoutRequest()

    expect(request).toHaveBeenCalledWith('hypeclip-auth-refresh', expect.any(Function))
    expect(order).toEqual(['lock', 'fetch'])
  })
})
