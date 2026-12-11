import { Logger } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { type UserServiceConfig } from '../config'
import { TwitchOAuthClient, TwitchOAuthError } from './twitch-oauth.client'

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token'
const USERS_URL = 'https://api.twitch.tv/helix/users'
const REVOKE_URL = 'https://id.twitch.tv/oauth2/revoke'

const CODE = 'gulfwdmys5lsm6qyz4xiz9q32l10'
const SECRET = 'client-secret-value'
const USER_TOKEN = 'user-access-token-value'

const config = {
  twitch: {
    clientId: 'client-id',
    clientSecret: SECRET,
    redirectUri: 'http://localhost:3000/auth/twitch/callback',
  },
} as UserServiceConfig

interface Call {
  init: RequestInit | undefined
  url: string
}

/** Faux fetch : chaque appel consomme la réponse suivante (une Response, ou une erreur levée). */
function setup(...replies: (Error | Response)[]) {
  const calls: Call[] = []
  const fakeFetch: typeof fetch = (input, init) => {
    calls.push({ init, url: input instanceof Request ? input.url : input.toString() })
    const reply = replies.shift()

    return reply instanceof Response
      ? Promise.resolve(reply)
      : Promise.reject(reply ?? new Error('appel inattendu'))
  }

  return { calls, client: new TwitchOAuthClient(config, fakeFetch) }
}

const json = (status: number, body: unknown) => Response.json(body, { status })

const TWITCH_USER = { display_name: 'Some_Streamer', id: '1234', login: 'some_streamer' }

/** L'erreur levée par `promise`, pour vérifier son type et son message. */
async function failure(promise: Promise<unknown>): Promise<TwitchOAuthError> {
  const error = await promise.catch((error_: unknown) => error_)

  expect(error).toBeInstanceOf(TwitchOAuthError)

  return error as TwitchOAuthError
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('TwitchOAuthClient.exchangeCode', () => {
  it("envoie le code, le secret et la redirect_uri, et renvoie l'access token", async () => {
    const { calls, client } = setup(json(200, { access_token: USER_TOKEN, token_type: 'bearer' }))

    await expect(client.exchangeCode(CODE)).resolves.toBe(USER_TOKEN)

    expect(calls[0]?.url).toBe(TOKEN_URL)
    expect(calls[0]?.init?.method).toBe('POST')
    expect(Object.fromEntries(calls[0]?.init?.body as URLSearchParams)).toEqual({
      client_id: 'client-id',
      client_secret: SECRET,
      code: CODE,
      grant_type: 'authorization_code',
      redirect_uri: 'http://localhost:3000/auth/twitch/callback',
    })
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('renvoie null quand Twitch refuse le code (400)', async () => {
    const { client } = setup(json(400, { message: 'Invalid authorization code', status: 400 }))

    await expect(client.exchangeCode(CODE)).resolves.toBeNull()
  })

  it('journalise le refus (400) en warn, avec le message de Twitch', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    const { client } = setup(json(400, { message: 'Invalid authorization code', status: 400 }))

    await client.exchangeCode(CODE)

    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0]?.[0])).toContain('Invalid authorization code')
  })

  it('le warn du refus ne reprend ni le code ni le secret, même renvoyés par Twitch', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    const { client } = setup(json(400, { message: `bad code ${CODE} for ${SECRET}\nfake line` }))

    await client.exchangeCode(CODE)

    const logged = String(warn.mock.calls[0]?.[0])
    expect(logged).toContain('bad code')
    expect(logged).not.toContain(CODE)
    expect(logged).not.toContain(SECRET)
    expect(logged).not.toContain('\n')
  })

  it('journalise aussi un refus (400) sans message lisible', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    const { client } = setup(new Response('pas du json', { status: 400 }))

    await expect(client.exchangeCode(CODE)).resolves.toBeNull()
    expect(warn).toHaveBeenCalledOnce()
  })

  it('lève 502 sur un 200 sans access_token', async () => {
    const { client } = setup(json(200, { token_type: 'bearer' }))

    expect(await failure(client.exchangeCode(CODE))).toMatchObject({ status: 502 })
  })

  it('lève 504 quand Twitch ne répond pas à temps', async () => {
    const { client } = setup(new DOMException('timeout', 'TimeoutError'))

    expect(await failure(client.exchangeCode(CODE))).toMatchObject({ status: 504 })
  })

  it('lève 503 quand Twitch est injoignable', async () => {
    const { client } = setup(new TypeError('fetch failed'))

    expect(await failure(client.exchangeCode(CODE))).toMatchObject({ status: 503 })
  })

  it('lève le statut de Twitch sur un 500', async () => {
    const { client } = setup(json(500, { message: 'oops' }))

    expect(await failure(client.exchangeCode(CODE))).toMatchObject({ status: 500 })
  })
})

describe('TwitchOAuthClient.getUser', () => {
  it('renvoie id, login et displayName du compte', async () => {
    const { calls, client } = setup(json(200, { data: [TWITCH_USER] }))

    await expect(client.getUser(USER_TOKEN)).resolves.toEqual({
      displayName: 'Some_Streamer',
      id: '1234',
      login: 'some_streamer',
    })
    expect(calls[0]?.url).toBe(USERS_URL)
    expect(calls[0]?.init?.headers).toEqual({
      Authorization: `Bearer ${USER_TOKEN}`,
      'Client-Id': 'client-id',
    })
  })

  it.each([
    ['data est vide', { data: [] }],
    ['data manque', {}],
    ['le login est hors format', { data: [{ ...TWITCH_USER, login: 'Some Streamer' }] }],
    ["l'id n'est pas numérique", { data: [{ ...TWITCH_USER, id: 'abc' }] }],
    ['le nom affiché est vide', { data: [{ ...TWITCH_USER, display_name: '' }] }],
  ])('lève 502 si %s', async (_label, body) => {
    const { client } = setup(json(200, body))

    expect(await failure(client.getUser(USER_TOKEN))).toMatchObject({ status: 502 })
  })

  it('lève le statut de Twitch sur un 401', async () => {
    const { client } = setup(json(401, { message: 'Invalid OAuth token' }))

    expect(await failure(client.getUser(USER_TOKEN))).toMatchObject({ status: 401 })
  })
})

describe('TwitchOAuthClient.revoke', () => {
  it("révoque le token de l'utilisateur", async () => {
    const { calls, client } = setup(new Response(null, { status: 200 }))

    await client.revoke(USER_TOKEN)

    expect(calls[0]?.url).toBe(REVOKE_URL)
    expect(Object.fromEntries(calls[0]?.init?.body as URLSearchParams)).toEqual({
      client_id: 'client-id',
      token: USER_TOKEN,
    })
  })

  it("n'échoue pas quand Twitch est injoignable ou refuse", async () => {
    await expect(setup(new TypeError('fetch failed')).client.revoke(USER_TOKEN)).resolves.toBe(
      undefined,
    )
    await expect(setup(json(400, {})).client.revoke(USER_TOKEN)).resolves.toBe(undefined)
  })
})

describe('TwitchOAuthClient : secrets', () => {
  it("aucun message d'erreur ne contient le code, le secret ou le token", async () => {
    const errors = [
      await failure(setup(json(500, { message: `bad ${CODE}` })).client.exchangeCode(CODE)),
      await failure(setup(new TypeError(`fetch ${SECRET}`)).client.exchangeCode(CODE)),
      await failure(setup(json(401, { message: USER_TOKEN })).client.getUser(USER_TOKEN)),
    ]

    for (const error of errors) {
      expect(error.message).not.toContain(CODE)
      expect(error.message).not.toContain(SECRET)
      expect(error.message).not.toContain(USER_TOKEN)
    }
  })
})
