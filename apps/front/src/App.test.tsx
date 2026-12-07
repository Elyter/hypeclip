import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, type RouteObject } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeFetch } from './api/fake-api'
import { App } from './App'
import { createQueryClient } from './lib/query-client'
import { createRoutes, pageRoutes, routes } from './routes'

function Boom(): never {
  throw new Error('boom')
}

function renderAt(path: string, routeTable: RouteObject[] = routes) {
  const router = createMemoryRouter(routeTable, { initialEntries: [path] })

  render(<App queryClient={createQueryClient({ retry: false })} router={router} />)

  return router
}

describe('routing', () => {
  // Le fil interroge la gateway : une fausse, vide, plutôt que le réseau.
  beforeEach(() => {
    vi.stubGlobal('fetch', createFakeFetch([]))
  })

  it.each([
    ['/', 'Derniers clips'],
    ['/channels/zerator', 'zerator'],
    ['/settings', 'Ma chaîne'],
    ['/admin', 'Administration'],
    ['/nope', 'Page introuvable'],
  ])('renders %s', (path, heading) => {
    renderAt(path)

    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeDefined()
  })

  it('navigates between pages from the header', async () => {
    const router = renderAt('/')

    await userEvent.click(screen.getByRole('link', { name: 'Administration' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Administration' })).toBeDefined()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('keeps the layout and logs the cause when a page crashes', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    renderAt('/boom', createRoutes([...pageRoutes, { element: <Boom />, path: 'boom' }]))

    expect(screen.getByRole('heading', { level: 1, name: 'Oups' })).toBeDefined()
    expect(screen.getByRole('navigation', { name: 'Navigation principale' })).toBeDefined()
    expect(consoleError).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' }))

    consoleError.mockRestore()
  })

  it('marks only the selected feed filter as current', () => {
    renderAt('/?filter=following')

    const filters = screen.getByRole('navigation', { name: 'Filtre du fil' })
    const current = filters.querySelectorAll('[aria-current="page"]')

    expect(current).toHaveLength(1)
    expect(current[0]?.textContent).toBe('Mes chaînes')
  })
})
