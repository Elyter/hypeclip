import { type AuthAccess, type User } from '@hypeclip/contracts'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest'

import { createFakeFetch } from '../api/fake-api'
import { App } from '../App'
import { createQueryClient } from '../lib/query-client'
import { routes } from '../routes'
import { getAccessToken } from './access-token'

const USER: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}

const access = (token: string, ttlMs = 15 * 60_000): AuthAccess => ({
  accessToken: token,
  accessTokenExpiresAt: new Date(Date.now() + ttlMs).toISOString(),
  user: USER,
})

type FetchMock = Mock<typeof fetch>

/**
 * Fausse gateway : `/auth/refresh` répond une session par access token donné, dans l'ordre (401
 * quand il n'y en a plus), valable 15 min à partir de la réponse ; `/auth/logout` 204 ; le reste
 * comme la fausse gateway du fil.
 */
function gateway(...tokens: string[]): FetchMock {
  const clips = createFakeFetch([])

  return vi.fn<typeof fetch>((input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)

    if (url.pathname === '/auth/refresh') {
      const token = tokens.shift()

      return Promise.resolve(
        token ? Response.json(access(token)) : new Response(null, { status: 401 }),
      )
    }

    if (url.pathname === '/auth/logout') {
      return Promise.resolve(new Response(null, { status: 204 }))
    }

    return clips(input, init)
  })
}

function renderAt(path: string, fetchMock: FetchMock) {
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter(routes, { initialEntries: [path] })

  render(<App queryClient={createQueryClient({ retry: false })} router={router} />)

  return router
}

/** Le chemin demandé par un appel à `fetch`. */
const pathOf = (input: Parameters<typeof fetch>[0]) =>
  new URL(input instanceof Request ? input.url : input).pathname

const refreshCalls = (fetchMock: FetchMock) =>
  fetchMock.mock.calls.filter(([input]) => pathOf(input) === '/auth/refresh')

afterEach(() => {
  vi.useRealTimers()
})

describe('AuthProvider', () => {
  it('au chargement, une session valide passe en connecté', async () => {
    const fetchMock = gateway('access-1')

    renderAt('/', fetchMock)

    expect(await screen.findByText('Some_Streamer')).toBeDefined()
    expect(getAccessToken()).toBe('access-1')
    const [, init] = refreshCalls(fetchMock)[0] ?? []
    expect(init).toMatchObject({ credentials: 'include', method: 'POST' })
  })

  it('sans session (401), propose la connexion avec Twitch', async () => {
    renderAt('/', gateway())

    const link = await screen.findByRole('link', { name: 'Se connecter avec Twitch' })

    expect(link.getAttribute('href')).toBe('http://localhost:3000/auth/twitch')
    expect(getAccessToken()).toBeUndefined()
  })

  it("renouvelle la session une minute avant l'expiration de l'access token", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = gateway('access-1', 'access-2')

    renderAt('/', fetchMock)
    await screen.findByText('Some_Streamer')
    expect(refreshCalls(fetchMock)).toHaveLength(1)

    await act(() => vi.advanceTimersByTimeAsync(13 * 60_000))
    expect(refreshCalls(fetchMock)).toHaveLength(1)

    await act(() => vi.advanceTimersByTimeAsync(60_000 + 1000))
    expect(refreshCalls(fetchMock)).toHaveLength(2)
    expect(getAccessToken()).toBe('access-2')
  })

  it("n'écrit jamais l'access token dans le stockage du navigateur", async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')

    renderAt('/', gateway('access-1'))
    await screen.findByText('Some_Streamer')

    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
  })

  it('la déconnexion appelle POST /auth/logout et repasse en visiteur', async () => {
    const fetchMock = gateway('access-1')
    renderAt('/', fetchMock)

    await userEvent.click(await screen.findByRole('button', { name: 'Se déconnecter' }))

    expect(await screen.findByRole('link', { name: 'Se connecter avec Twitch' })).toBeDefined()
    const logout = fetchMock.mock.calls.find(([input]) => pathOf(input) === '/auth/logout')
    expect(logout?.[1]).toMatchObject({ credentials: 'include', method: 'POST' })
    expect(getAccessToken()).toBeUndefined()
  })

  it('repasse en visiteur même si la déconnexion échoue côté gateway', async () => {
    const fetchMock = gateway('access-1')
    renderAt('/', fetchMock)
    await screen.findByText('Some_Streamer')
    fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status: 503 })))

    await userEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))

    expect(await screen.findByRole('link', { name: 'Se connecter avec Twitch' })).toBeDefined()
  })
})

describe('retour de Twitch', () => {
  it.each([
    ['error', 'La connexion avec Twitch a échoué. Réessayez.'],
    ['cancelled', 'Connexion annulée.'],
  ])('?login=%s affiche un message et retire le paramètre', async (outcome, message) => {
    const router = renderAt(`/?login=${outcome}`, gateway())

    const alert = await screen.findByRole('alert')

    expect(alert.textContent).toBe(message)
    expect(router.state.location.search).toBe('')
  })
})
