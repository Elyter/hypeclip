import { afterEach, describe, expect, it, vi } from 'vitest'

import { setAccessToken, setUnauthorizedHandler } from '../auth/access-token'
import { ApiError, getJson } from './client'

function headersOf(call: undefined | unknown[]): Headers {
  return new Headers((call?.[1] as RequestInit | undefined)?.headers)
}

afterEach(() => {
  setAccessToken(undefined)
  setUnauthorizedHandler(undefined)
})

describe('getJson', () => {
  it("n'envoie pas d'en-tête Authorization sans session", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({ ok: true })))
    vi.stubGlobal('fetch', fetchMock)

    await getJson('/clips', {})

    expect(headersOf(fetchMock.mock.calls[0]).has('authorization')).toBe(false)
  })

  it("envoie l'access token en mémoire", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({ ok: true })))
    vi.stubGlobal('fetch', fetchMock)
    setAccessToken('access-1')

    await getJson('/clips', {})

    expect(headersOf(fetchMock.mock.calls[0]).get('authorization')).toBe('Bearer access-1')
  })

  it('un 401 déclenche un renouvellement puis rejoue l’appel une seule fois', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    setAccessToken('expired')
    const renew = vi.fn(() => {
      setAccessToken('access-2')

      return Promise.resolve(true)
    })
    setUnauthorizedHandler(renew)

    await expect(getJson('/clips', {})).resolves.toEqual({ ok: true })

    expect(renew).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(headersOf(fetchMock.mock.calls[1]).get('authorization')).toBe('Bearer access-2')
  })

  it('un second 401 remonte, sans boucler', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 401 })))
    vi.stubGlobal('fetch', fetchMock)
    setAccessToken('expired')
    setUnauthorizedHandler(() => Promise.resolve(true))

    await expect(getJson('/clips', {})).rejects.toEqual(new ApiError(401))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('un 401 sans session ne tente pas de renouvellement', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))),
    )
    const renew = vi.fn(() => Promise.resolve(true))
    setUnauthorizedHandler(renew)

    await expect(getJson('/clips', {})).rejects.toBeInstanceOf(ApiError)
    expect(renew).not.toHaveBeenCalled()
  })
})
