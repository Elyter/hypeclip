import { describe, expect, it } from 'vitest'

import { TwitchApiError, TwitchClient } from './index.js'

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token'

interface Call {
  init: RequestInit | undefined
  url: string
}

function json(status: number, body: unknown): Response {
  return Response.json(body, { status })
}

function sentRefreshToken(call: Call | undefined): null | string | undefined {
  return (call?.init?.body as undefined | URLSearchParams)?.get('refresh_token')
}

/** Faux fetch : le endpoint OAuth rend access-1, access-2... ; les appels Helix consomment helixResponses dans l'ordre. */
function setup(...helixResponses: Response[]) {
  const helixCalls: Call[] = []
  const tokenCalls: Call[] = []
  const fakeFetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString()

    if (url === TOKEN_URL) {
      tokenCalls.push({ init, url })
      const n = tokenCalls.length

      return Promise.resolve(
        json(200, { access_token: `access-${n}`, refresh_token: `refresh-${n}` }),
      )
    }

    helixCalls.push({ init, url })
    const response = helixResponses.shift()

    return response ? Promise.resolve(response) : Promise.reject(new Error('appel Helix inattendu'))
  }
  const client = new TwitchClient({
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    fetch: fakeFetch,
    refreshToken: 'refresh-0',
  })

  return { client, helixCalls, tokenCalls }
}

describe('TwitchClient.createClip', () => {
  it('renouvelle le token puis crée le clip de la chaîne', async () => {
    const { client, helixCalls, tokenCalls } = setup(
      json(202, { data: [{ edit_url: 'https://clips.twitch.tv/Abc/edit', id: 'Abc' }] }),
    )

    await expect(client.createClip('1234')).resolves.toEqual({
      editUrl: 'https://clips.twitch.tv/Abc/edit',
      id: 'Abc',
    })

    expect(sentRefreshToken(tokenCalls[0])).toBe('refresh-0')
    expect(helixCalls[0]?.url).toBe('https://api.twitch.tv/helix/clips?broadcaster_id=1234')
    expect(helixCalls[0]?.init?.method).toBe('POST')
    expect(helixCalls[0]?.init?.headers).toEqual({
      Authorization: 'Bearer access-1',
      'Client-Id': 'test-client-id',
    })
  })

  it('réutilise le token tant qu’il est valide', async () => {
    const created = { data: [{ edit_url: 'https://clips.twitch.tv/A/edit', id: 'A' }] }
    const { client, tokenCalls } = setup(json(202, created), json(202, created))

    await client.createClip('1234')
    await client.createClip('1234')

    expect(tokenCalls).toHaveLength(1)
  })

  it('renouvelle le token et réessaie une fois sur un 401', async () => {
    const { client, helixCalls, tokenCalls } = setup(
      json(401, { message: 'Invalid OAuth token' }),
      json(202, { data: [{ edit_url: 'https://clips.twitch.tv/B/edit', id: 'B' }] }),
    )

    await expect(client.createClip('1234')).resolves.toMatchObject({ id: 'B' })

    expect(tokenCalls).toHaveLength(2)
    expect(sentRefreshToken(tokenCalls[1])).toBe('refresh-1')
    expect(helixCalls[1]?.init?.headers).toMatchObject({ Authorization: 'Bearer access-2' })
  })

  it('remonte le statut quand Twitch refuse le clip', async () => {
    const { client } = setup(json(403, { message: 'Clips are disabled' }))

    const error = await client.createClip('1234').catch((error: unknown) => error)

    expect(error).toBeInstanceOf(TwitchApiError)
    expect(error).toMatchObject({ message: 'Clips are disabled', status: 403 })
  })

  it('refuse un broadcasterId invalide sans appeler Twitch', async () => {
    const { client, helixCalls, tokenCalls } = setup()

    await expect(client.createClip('12&id=34')).rejects.toThrow(TypeError)
    expect([...helixCalls, ...tokenCalls]).toHaveLength(0)
  })

  it('échoue si Twitch refuse le renouvellement du token', async () => {
    let calls = 0
    const client = new TwitchClient({
      clientId: 'test-client-id',
      clientSecret: 'test-client-secret',
      fetch: () => {
        calls += 1

        return Promise.resolve(json(400, { message: 'Invalid refresh token' }))
      },
      refreshToken: 'refresh-0',
    })

    await expect(client.createClip('1234')).rejects.toMatchObject({ status: 400 })
    expect(calls).toBe(1)
  })
})

describe('TwitchClient.getClip', () => {
  it('renvoie le clip une fois créé', async () => {
    const { client, helixCalls } = setup(
      json(200, {
        data: [
          {
            broadcaster_id: '1234',
            created_at: '2026-12-07T09:30:00Z',
            duration: 30,
            id: 'Abc',
            thumbnail_url: 'https://clips-media-assets2.twitch.tv/abc.jpg',
            title: 'Gros moment',
            url: 'https://clips.twitch.tv/Abc',
          },
        ],
      }),
    )

    await expect(client.getClip('Abc')).resolves.toEqual({
      broadcasterId: '1234',
      createdAt: '2026-12-07T09:30:00Z',
      duration: 30,
      id: 'Abc',
      thumbnailUrl: 'https://clips-media-assets2.twitch.tv/abc.jpg',
      title: 'Gros moment',
      url: 'https://clips.twitch.tv/Abc',
    })
    expect(helixCalls[0]?.url).toBe('https://api.twitch.tv/helix/clips?id=Abc')
  })

  it('renvoie null tant que Twitch n’a pas fini de créer le clip', async () => {
    const { client } = setup(json(200, { data: [] }))

    await expect(client.getClip('Abc')).resolves.toBeNull()
  })

  it('refuse un clipId invalide sans appeler Twitch', async () => {
    const { client, helixCalls, tokenCalls } = setup()

    await expect(client.getClip('../users')).rejects.toThrow(TypeError)
    expect([...helixCalls, ...tokenCalls]).toHaveLength(0)
  })
})

describe('TwitchClient', () => {
  it('refuse de démarrer sans identifiants', () => {
    expect(() => new TwitchClient({ clientId: '', clientSecret: 'x', refreshToken: 'y' })).toThrow(
      TypeError,
    )
  })
})
