import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  TwitchApiError,
  TwitchAuthError,
  TwitchClient,
  type TwitchClientOptions,
  TwitchInputError,
} from './index.js'

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token'
const CREATED = { data: [{ edit_url: 'https://clips.twitch.tv/Abc/edit', id: 'Abc' }] }

interface Call {
  init: RequestInit | undefined
  url: string
}

/** Réponse du faux fetch : une Response, ou une erreur pour simuler un échec de transport. */
type FakeReply = Error | Response

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { headers, status })
}

function sentRefreshToken(call: Call | undefined): null | string | undefined {
  return (call?.init?.body as undefined | URLSearchParams)?.get('refresh_token')
}

/**
 * Faux fetch. Le endpoint OAuth rend access-1/refresh-1, access-2/refresh-2... sauf si `tokenReplies`
 * est fourni ; les appels Helix consomment `helixReplies` dans l'ordre.
 */
function setup({
  helix: helixReplies = [],
  options = {},
  token: tokenReplies,
}: {
  helix?: FakeReply[]
  options?: Partial<TwitchClientOptions>
  token?: FakeReply[]
} = {}) {
  const helixCalls: Call[] = []
  const tokenCalls: Call[] = []
  const reply = (value: FakeReply | undefined) =>
    value instanceof Response
      ? Promise.resolve(value)
      : Promise.reject(value ?? new Error('appel inattendu'))

  const fakeFetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString()

    if (url === TOKEN_URL) {
      tokenCalls.push({ init, url })
      const n = tokenCalls.length

      return reply(
        tokenReplies
          ? tokenReplies.shift()
          : json(200, { access_token: `access-${n}`, refresh_token: `refresh-${n}` }),
      )
    }

    helixCalls.push({ init, url })

    return reply(helixReplies.shift())
  }
  const client = new TwitchClient({
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    fetch: fakeFetch,
    refreshToken: 'refresh-0',
    ...options,
  })

  return { client, helixCalls, tokenCalls }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('TwitchClient.createClip', () => {
  it('renouvelle le token puis crée le clip de la chaîne', async () => {
    const { client, helixCalls, tokenCalls } = setup({ helix: [json(202, CREATED)] })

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
    const { client, tokenCalls } = setup({ helix: [json(202, CREATED), json(202, CREATED)] })

    await client.createClip('1234')
    await client.createClip('1234')

    expect(tokenCalls).toHaveLength(1)
  })

  it('partage un seul renouvellement entre deux appels simultanés', async () => {
    const { client, tokenCalls } = setup({ helix: [json(202, CREATED), json(202, CREATED)] })

    await Promise.all([client.createClip('1234'), client.createClip('1234')])

    expect(tokenCalls).toHaveLength(1)
  })

  it('renouvelle un token expiré et réessaie une fois sur un 401', async () => {
    const { client, helixCalls, tokenCalls } = setup({
      helix: [
        json(202, CREATED),
        json(401, { message: 'Invalid OAuth token' }),
        json(202, CREATED),
      ],
    })

    await client.createClip('1234')
    await expect(client.createClip('1234')).resolves.toMatchObject({ id: 'Abc' })

    expect(tokenCalls).toHaveLength(2)
    expect(sentRefreshToken(tokenCalls[1])).toBe('refresh-1')
    expect(helixCalls[2]?.init?.headers).toMatchObject({ Authorization: 'Bearer access-2' })
  })

  it('lève un 401 sans boucler si le nouvel essai est aussi refusé', async () => {
    const unauthorized = () => json(401, { message: 'Invalid OAuth token' })
    const { client, tokenCalls } = setup({
      helix: [json(202, CREATED), unauthorized(), unauthorized()],
    })

    await client.createClip('1234')

    await expect(client.createClip('1234')).rejects.toMatchObject({
      name: 'TwitchApiError',
      status: 401,
    })
    expect(tokenCalls).toHaveLength(2)
  })

  it('ne renouvelle pas à nouveau un token qui vient d’être obtenu', async () => {
    const { client, helixCalls, tokenCalls } = setup({
      helix: [json(401, { message: 'Missing scope: clips:edit' })],
    })

    await expect(client.createClip('1234')).rejects.toMatchObject({ status: 401 })
    expect(tokenCalls).toHaveLength(1)
    expect(helixCalls).toHaveLength(1)
  })

  it('remonte le statut quand Twitch refuse le clip', async () => {
    const { client } = setup({ helix: [json(403, { message: 'Clips are disabled' })] })

    const error = await client.createClip('1234').catch((error: unknown) => error)

    expect(error).toBeInstanceOf(TwitchApiError)
    expect(error).not.toBeInstanceOf(TwitchAuthError)
    expect(error).toMatchObject({ message: 'Clips are disabled', status: 403 })
  })

  it('donne le délai Retry-After sur un 429', async () => {
    const { client } = setup({ helix: [json(429, {}, { 'Retry-After': '2' })] })

    await expect(client.createClip('1234')).rejects.toMatchObject({
      retryAfterMs: 2000,
      status: 429,
    })
  })

  it('calcule le délai depuis Ratelimit-Reset', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    const { client } = setup({ helix: [json(429, {}, { 'Ratelimit-Reset': '1700000003' })] })

    await expect(client.createClip('1234')).rejects.toMatchObject({ retryAfterMs: 3000 })
  })

  it('n’indique pas de délai sur un refus définitif', async () => {
    const { client } = setup({ helix: [json(403, {}, { 'Retry-After': '2' })] })

    await expect(client.createClip('1234')).rejects.toMatchObject({ retryAfterMs: undefined })
  })

  it('refuse un broadcasterId invalide sans appeler Twitch', async () => {
    const { client, helixCalls, tokenCalls } = setup()

    await expect(client.createClip('12&id=34')).rejects.toThrow(TwitchInputError)
    expect([...helixCalls, ...tokenCalls]).toHaveLength(0)
  })

  it('lève une 502 si la réponse ne contient pas de clip', async () => {
    const { client } = setup({ helix: [json(202, { data: [] })] })

    await expect(client.createClip('1234')).rejects.toMatchObject({ status: 502 })
  })
})

describe('TwitchClient : réponses et transport', () => {
  it('lève une 502 sur une réponse 2xx sans tableau data', async () => {
    const { client } = setup({ helix: [json(200, {})] })

    await expect(client.getClip('Abc')).rejects.toMatchObject({
      name: 'TwitchApiError',
      status: 502,
    })
  })

  it('lève une 502 sur une réponse 2xx illisible', async () => {
    const { client } = setup({ helix: [new Response('<html>', { status: 200 })] })

    await expect(client.getClip('Abc')).rejects.toMatchObject({ status: 502 })
  })

  it('lève une 504 quand Twitch ne répond pas à temps', async () => {
    const { client } = setup({ helix: [new DOMException('timeout', 'TimeoutError')] })

    await expect(client.getClip('Abc')).rejects.toMatchObject({
      name: 'TwitchApiError',
      status: 504,
    })
  })

  it('lève une 503 quand Twitch est injoignable', async () => {
    const { client } = setup({ helix: [new TypeError('fetch failed')] })

    await expect(client.getClip('Abc')).rejects.toMatchObject({
      name: 'TwitchApiError',
      status: 503,
    })
  })
})

describe('TwitchClient : renouvellement du token', () => {
  it('lève une TwitchAuthError si Twitch refuse le renouvellement', async () => {
    const { client, helixCalls } = setup({
      token: [json(400, { message: 'Invalid refresh token' })],
    })

    const error = await client.createClip('1234').catch((error: unknown) => error)

    expect(error).toBeInstanceOf(TwitchAuthError)
    expect(error).toMatchObject({ status: 400 })
    expect(helixCalls).toHaveLength(0)
  })

  it('lève une TwitchAuthError si la réponse n’a pas de refresh token', async () => {
    const { client } = setup({ token: [json(200, { access_token: 'access-1' })] })

    const error = await client.createClip('1234').catch((error: unknown) => error)

    expect(error).toBeInstanceOf(TwitchAuthError)
    expect(error).toMatchObject({ status: 502 })
  })

  it('garde l’ancien refresh token après une réponse invalide', async () => {
    const { client, tokenCalls } = setup({
      helix: [json(202, CREATED)],
      token: [
        json(200, { access_token: 'access-1' }),
        json(200, { access_token: 'a', refresh_token: 'r' }),
      ],
    })

    await client.createClip('1234').catch(() => {})
    await client.createClip('1234')

    expect(sentRefreshToken(tokenCalls[1])).toBe('refresh-0')
  })

  it('signale le nouveau refresh token pour qu’il soit stocké', async () => {
    const onRefreshToken = vi.fn()
    const { client } = setup({ helix: [json(202, CREATED)], options: { onRefreshToken } })

    await client.createClip('1234')

    expect(onRefreshToken).toHaveBeenCalledWith('refresh-1')
  })

  it('ne signale rien si le refresh token ne change pas', async () => {
    const onRefreshToken = vi.fn()
    const { client } = setup({
      helix: [json(202, CREATED)],
      options: { onRefreshToken },
      token: [json(200, { access_token: 'access-1', refresh_token: 'refresh-0' })],
    })

    await client.createClip('1234')

    expect(onRefreshToken).not.toHaveBeenCalled()
  })
})

describe('TwitchClient.getClip', () => {
  it('renvoie le clip une fois créé', async () => {
    const { client, helixCalls } = setup({
      helix: [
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
      ],
    })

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
    const { client } = setup({ helix: [json(200, { data: [] })] })

    await expect(client.getClip('Abc')).resolves.toBeNull()
  })

  it('refuse un clipId invalide sans appeler Twitch', async () => {
    const { client, helixCalls, tokenCalls } = setup()

    await expect(client.getClip('../users')).rejects.toThrow(TwitchInputError)
    expect([...helixCalls, ...tokenCalls]).toHaveLength(0)
  })
})

describe('TwitchClient.getUserByLogin', () => {
  const USER = { display_name: 'Some_Streamer', id: '12345678', login: 'some_streamer' }

  it('renvoie le compte du login', async () => {
    const { client, helixCalls } = setup({ helix: [json(200, { data: [USER] })] })

    await expect(client.getUserByLogin('some_streamer')).resolves.toEqual({
      displayName: 'Some_Streamer',
      id: '12345678',
      login: 'some_streamer',
    })
    expect(helixCalls[0]?.url).toBe('https://api.twitch.tv/helix/users?login=some_streamer')
    expect(helixCalls[0]?.init?.method).toBe('GET')
  })

  it('renvoie null si aucun compte ne porte ce login', async () => {
    const { client } = setup({ helix: [json(200, { data: [] })] })

    await expect(client.getUserByLogin('nobody_here')).resolves.toBeNull()
  })

  it.each([['Some_Streamer'], ['some&id=1'], [''], ['a'.repeat(26)]])(
    'refuse le login %j sans appeler Twitch',
    async (login) => {
      const { client, helixCalls, tokenCalls } = setup()

      await expect(client.getUserByLogin(login)).rejects.toThrow(TwitchInputError)
      expect([...helixCalls, ...tokenCalls]).toHaveLength(0)
    },
  )

  it.each([
    ['sans identifiant', { ...USER, id: undefined }],
    ['avec un identifiant non numérique', { ...USER, id: 'abc' }],
    ['sans nom affiché', { ...USER, display_name: '' }],
  ])('lève une 502 sur un compte %s', async (_label, user) => {
    const { client } = setup({ helix: [json(200, { data: [user] })] })

    await expect(client.getUserByLogin('some_streamer')).rejects.toMatchObject({ status: 502 })
  })
})

describe('TwitchClient', () => {
  it('refuse de démarrer sans identifiants', () => {
    expect(() => new TwitchClient({ clientId: '', clientSecret: 'x', refreshToken: 'y' })).toThrow(
      TwitchInputError,
    )
  })
})
