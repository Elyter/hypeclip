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

type Reply = AuthAccess | Error | number | Promise<string> | string

/** Une promesse résolue à la main par le test. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

/**
 * Fausse gateway : `/auth/refresh` consomme les réponses données, dans l'ordre (401 quand il n'y en
 * a plus) : un access token donne une session valable 15 min à partir de la réponse (une promesse,
 * quand elle se résout), une `AuthAccess` est renvoyée telle quelle, un nombre donne ce statut, une
 * Error une panne réseau. `/auth/logout` 204 ; le reste comme la fausse gateway du fil.
 */
function gateway(...replies: Reply[]): FetchMock {
  const clips = createFakeFetch([])

  return vi.fn<typeof fetch>((input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)

    if (url.pathname === '/auth/refresh') {
      const reply = replies.shift() ?? 401

      if (reply instanceof Error) {
        return Promise.reject(reply)
      }

      if (reply instanceof Promise) {
        return reply.then((token) => Response.json(access(token)))
      }

      if (typeof reply === 'object') {
        return Promise.resolve(Response.json(reply))
      }

      return Promise.resolve(
        typeof reply === 'number'
          ? new Response(null, { status: reply })
          : Response.json(access(reply)),
      )
    }

    if (url.pathname === '/auth/logout') {
      return Promise.resolve(new Response(null, { status: 204 }))
    }

    return clips(input, init)
  })
}

function renderAt(
  path: string,
  fetchMock: FetchMock,
  queryClient = createQueryClient({ retry: false }),
) {
  vi.stubGlobal('fetch', fetchMock)
  const router = createMemoryRouter(routes, { initialEntries: [path] })

  render(<App queryClient={queryClient} router={router} />)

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

  it('une déconnexion pendant un renouvellement en cours ignore sa réponse', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
    const pending = deferred<string>()
    const fetchMock = gateway('access-1', pending.promise)

    renderAt('/', fetchMock)
    await screen.findByText('Some_Streamer')
    // Le timer de 14 min lance le renouvellement, dont la réponse se fait attendre.
    await act(() => vi.advanceTimersByTimeAsync(14 * 60_000 + 1000))
    expect(refreshCalls(fetchMock)).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: 'Se déconnecter' }))
    await act(async () => {
      pending.resolve('access-2')
      await pending.promise
    })

    expect(screen.getByRole('link', { name: 'Se connecter avec Twitch' })).toBeDefined()
    expect(screen.queryByText('Some_Streamer')).toBeNull()
    expect(getAccessToken()).toBeUndefined()

    // Aucun renouvellement programmé par la réponse ignorée.
    await act(() => vi.advanceTimersByTimeAsync(15 * 60_000))
    expect(refreshCalls(fetchMock)).toHaveLength(2)
  })

  it("ne renouvelle pas en boucle quand l'horloge du poste avance de 20 min", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const iat = Math.floor(Date.now() / 1000) - 20 * 60
    const payload = btoa(JSON.stringify({ exp: iat + 15 * 60, iat })).replaceAll('=', '')
    // Vu du poste, l'access token a déjà expiré il y a 5 min.
    const skewed = (token: string): AuthAccess => ({
      ...access(`eyJhbGciOiJSUzI1NiJ9.${payload}.${token}`),
      accessTokenExpiresAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    })
    const fetchMock = gateway(skewed('a'), skewed('b'))

    renderAt('/', fetchMock)
    await screen.findByText('Some_Streamer')

    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(refreshCalls(fetchMock)).toHaveLength(1)

    await act(() => vi.advanceTimersByTimeAsync(13 * 60_000 + 1000))
    expect(refreshCalls(fetchMock)).toHaveLength(2)
  })

  it('la déconnexion réinitialise le cache des requêtes', async () => {
    const queryClient = createQueryClient({ retry: false })
    const reset = vi.spyOn(queryClient, 'resetQueries')
    renderAt('/', gateway('access-1'), queryClient)
    await screen.findByText('Some_Streamer')
    expect(reset).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))

    expect(reset).toHaveBeenCalledOnce()
  })

  it('un changement de compte (depuis un autre onglet) réinitialise le cache des requêtes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const queryClient = createQueryClient({ retry: false })
    const reset = vi.spyOn(queryClient, 'resetQueries')
    const other: AuthAccess = {
      ...access('access-2'),
      user: { ...USER, displayName: 'Other_Streamer', id: '019af0c2-6b1e-7c3a-9d4e-ba9876543210' },
    }
    renderAt('/', gateway('access-1', other), queryClient)
    await screen.findByText('Some_Streamer')

    await act(() => vi.advanceTimersByTimeAsync(14 * 60_000 + 1000))

    expect(await screen.findByText('Other_Streamer')).toBeDefined()
    expect(reset).toHaveBeenCalledOnce()
  })

  it("n'affiche pas « Se connecter » pendant le premier renouvellement", async () => {
    const pending = deferred<string>()
    renderAt('/', gateway(pending.promise))

    expect(screen.queryByRole('link', { name: 'Se connecter avec Twitch' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Se connecter avec Twitch' })).toBeNull()

    await act(async () => {
      pending.resolve('access-1')
      await pending.promise
    })
    expect(await screen.findByText('Some_Streamer')).toBeDefined()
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
    ['error', 'alert', 'La connexion avec Twitch a échoué. Réessayez.'],
    ['cancelled', 'status', 'Connexion annulée.'],
  ] as const)(
    '?login=%s affiche un message (%s) et retire le paramètre',
    async (outcome, role, message) => {
      const router = renderAt(`/?login=${outcome}`, gateway())

      const notice = await screen.findByRole(role)

      expect(notice.textContent).toContain(message)
      expect(router.state.location.search).toBe('')
    },
  )

  it('le message se ferme', async () => {
    renderAt('/?login=error', gateway())
    await screen.findByRole('alert')

    await userEvent.click(screen.getByRole('button', { name: 'Fermer le message' }))

    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('le message disparaît au changement de page, et ne revient pas avec la page de retour', async () => {
    const router = renderAt('/?login=error', gateway())
    await screen.findByRole('alert')

    await act(() => router.navigate('/channels/foo'))
    expect(screen.queryByRole('alert')).toBeNull()

    await act(() => router.navigate('/'))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('pannes passagères du renouvellement', () => {
  it('une gateway indisponible ne déconnecte pas : la session est redemandée peu après', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = gateway('access-1', 503, 'access-2')

    renderAt('/', fetchMock)
    await screen.findByText('Some_Streamer')
    await act(() => vi.advanceTimersByTimeAsync(14 * 60_000 + 1000))

    expect(refreshCalls(fetchMock)).toHaveLength(2)
    expect(screen.getByText('Some_Streamer')).toBeDefined()

    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(refreshCalls(fetchMock)).toHaveLength(3)
    expect(getAccessToken()).toBe('access-2')
  })

  it('au chargement, une panne réseau affiche la connexion puis retrouve la session', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderAt('/', gateway(new TypeError('Failed to fetch'), 'access-1'))

    expect(await screen.findByRole('link', { name: 'Se connecter avec Twitch' })).toBeDefined()

    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(await screen.findByText('Some_Streamer')).toBeDefined()
  })

  it('reprend tout de suite quand le navigateur retrouve le réseau', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderAt('/', gateway(new TypeError('Failed to fetch'), 'access-1'))
    await screen.findByRole('link', { name: 'Se connecter avec Twitch' })

    act(() => {
      globalThis.dispatchEvent(new Event('online'))
    })

    expect(await screen.findByText('Some_Streamer')).toBeDefined()
  })

  it('borne la durée du renouvellement, pour ne pas bloquer les autres onglets', async () => {
    const fetchMock = gateway('access-1')

    renderAt('/', fetchMock)
    await screen.findByText('Some_Streamer')

    const [, init] = refreshCalls(fetchMock)[0] ?? []
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })
})
