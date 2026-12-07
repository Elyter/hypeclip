import { type Clip } from '@hypeclip/contracts'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter } from 'react-router'
import { describe, expect, it, type Mock, vi } from 'vitest'

import { createFakeFetch, makeFakeClips } from '../api/fake-api'
import { App } from '../App'
import { createQueryClient } from '../lib/query-client'
import { routes } from '../routes'

type FetchMock = Mock<typeof fetch>

function fakeGateway(clips: readonly Clip[]): FetchMock {
  return vi.fn(createFakeFetch(clips))
}

async function findClipItems() {
  const list = await screen.findByRole('list', { name: 'Clips' })

  return within(list).getAllByRole('listitem')
}

/** Monte l'app sur `path`, avec `fetchMock` à la place du réseau et sans nouvel essai en cas d'erreur. */
function renderAt(path: string, fetchMock: FetchMock) {
  vi.stubGlobal('fetch', fetchMock)

  const queryClient = createQueryClient()

  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  })

  const router = createMemoryRouter(routes, { initialEntries: [path] })

  render(<App queryClient={queryClient} router={router} />)

  return router
}

/** Les urls demandées à la gateway, dans l'ordre. */
function requestedUrls(fetchMock: FetchMock): URL[] {
  return fetchMock.mock.calls.map(([input]) => new URL(input as string))
}

const loadMore = () => screen.getByRole('button', { name: 'Charger plus' })

describe('fil des clips', () => {
  it('affiche le chargement, puis les 20 clips les plus récents en premier', async () => {
    const clips = makeFakeClips(45)
    const fetchMock = fakeGateway(clips)

    renderAt('/', fetchMock)

    expect(screen.getByRole('status').textContent).toBe('Chargement des clips…')

    const items = await findClipItems()
    const dates = items.map((item) => item.querySelector('time')?.dateTime)

    expect(items).toHaveLength(20)
    expect(dates).toEqual(clips.slice(0, 20).map((clip) => clip.confirmedAt))

    const [url] = requestedUrls(fetchMock)

    expect(url?.pathname).toBe('/clips')
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({ limit: '20' })
  })

  it('charge la page suivante avec le curseur reçu, jusqu’à la fin du fil', async () => {
    const fetchMock = fakeGateway(makeFakeClips(45))

    renderAt('/', fetchMock)
    await findClipItems()

    await userEvent.click(loadMore())
    expect(await findClipItems()).toHaveLength(40)

    await userEvent.click(loadMore())
    expect(await findClipItems()).toHaveLength(45)

    expect(requestedUrls(fetchMock).map((url) => url.searchParams.get('cursor'))).toEqual([
      null,
      'p20',
      'p40',
    ])
    expect(screen.queryByRole('button', { name: 'Charger plus' })).toBeNull()
    expect(screen.getByText('Fin du fil.')).toBeDefined()
  })

  it('filtre le fil sur la chaîne de la page', async () => {
    const fetchMock = fakeGateway(makeFakeClips(45))

    renderAt('/channels/kamet0', fetchMock)

    const items = await findClipItems()

    expect(requestedUrls(fetchMock)[0]?.searchParams.get('channelLogin')).toBe('kamet0')
    expect(items).toHaveLength(11)
    // Sur la page de la chaîne, inutile de répéter son nom sur chaque clip.
    expect(screen.queryByRole('link', { name: 'kamet0' })).toBeNull()

    for (const item of items) {
      expect(within(item).getByRole('link').getAttribute('aria-label')).toContain('kamet0')
    }
  })

  it('ouvre chaque clip sur Twitch dans un nouvel onglet', async () => {
    const [clip] = makeFakeClips(1)

    renderAt('/', fakeGateway(clip ? [clip] : []))

    const link = await screen.findByRole('link', { name: /^Ouvrir sur Twitch le clip de zerator/ })

    expect(link.getAttribute('href')).toBe('https://clips.twitch.tv/FakeClip0')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('mène à la page de la chaîne depuis le fil global', async () => {
    const router = renderAt('/', fakeGateway(makeFakeClips(1)))

    await userEvent.click(await screen.findByRole('link', { name: 'zerator' }))

    expect(router.state.location.pathname).toBe('/channels/zerator')
  })

  it.each([
    ['/', "Aucun clip pour l'instant."],
    ['/channels/zerator', "Aucun clip pour zerator pour l'instant."],
  ])('affiche un fil vide sur %s', async (path, message) => {
    renderAt(path, fakeGateway([]))

    expect(await screen.findByText(message, { exact: false })).toBeDefined()
    expect(screen.queryByRole('list', { name: 'Clips' })).toBeNull()
  })

  it('affiche une erreur au premier chargement et permet de réessayer', async () => {
    const fetchMock = fakeGateway(makeFakeClips(3)).mockResolvedValueOnce(
      new Response(null, { status: 502 }),
    )

    renderAt('/', fetchMock)

    const alert = await screen.findByRole('alert')

    expect(alert.textContent).toContain('Impossible de charger les clips')

    await userEvent.click(within(alert).getByRole('button', { name: 'Réessayer' }))

    expect(await findClipItems()).toHaveLength(3)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    [429, 'Trop de requêtes'],
    [503, 'Le service des clips ne répond pas'],
    [504, 'Le service des clips ne répond pas'],
    [400, 'La gateway ne répond pas ou a renvoyé une réponse inattendue'],
  ])('explique une erreur %i de la gateway', async (status, reason) => {
    renderAt('/', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status })))

    const alert = await screen.findByRole('alert')

    expect(alert.textContent).toContain(reason)
  })

  it('refuse une réponse hors contrat, comme une url qui ne mène pas à Twitch', async () => {
    const [clip] = makeFakeClips(1)
    const body = { clips: [{ ...clip, url: 'https://evil.example/clip' }], nextCursor: null }

    renderAt('/', vi.fn<typeof fetch>().mockResolvedValue(Response.json(body)))

    const alert = await screen.findByRole('alert')

    expect(alert.textContent).toContain('Impossible de charger')
    expect(screen.queryByRole('link', { name: /Ouvrir sur Twitch/ })).toBeNull()
  })

  it('garde les clips affichés quand la page suivante échoue, et permet de réessayer', async () => {
    const fetchMock = fakeGateway(makeFakeClips(45))

    renderAt('/', fetchMock)
    await findClipItems()

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await userEvent.click(loadMore())

    const alert = await screen.findByRole('alert')

    expect(alert.textContent).toContain('Impossible de charger la suite')
    expect(await findClipItems()).toHaveLength(20)

    await userEvent.click(loadMore())

    expect(await findClipItems()).toHaveLength(40)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
