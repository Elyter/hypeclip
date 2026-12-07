import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeFetch } from './api/fake-api'
import { App } from './App'
import { createQueryClient } from './lib/query-client'
import { routes } from './routes'

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })

  render(<App queryClient={createQueryClient()} router={router} />)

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

    expect(router.state.location.pathname).toBe('/admin')
    expect(screen.getByRole('heading', { level: 1, name: 'Administration' })).toBeDefined()
  })

  it('marks only the selected feed filter as current', () => {
    renderAt('/?filter=following')

    const filters = screen.getByRole('navigation', { name: 'Filtre du fil' })
    const current = filters.querySelectorAll('[aria-current="page"]')

    expect(current).toHaveLength(1)
    expect(current[0]?.textContent).toBe('Mes chaînes')
  })
})
