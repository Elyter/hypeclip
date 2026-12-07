import { type AuthSession, type User } from '@hypeclip/contracts'
import { type INestApplication, Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { type Observable, of, throwError } from 'rxjs'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest'

import { AppModule } from '../app.module'
import { configureApp } from '../configure-app'
import { NATS_CLIENT, NatsRequester } from '../nats/nats-requester'
import { generateTestKeys, type TestKeys } from '../testing/tokens'

const FRONT_URL = 'http://localhost:5173'
const REDIRECT_URI = 'http://localhost:3000/auth/twitch/callback'
const REFRESH_TOKEN = 'q7ZAxk2nN5fQ-yZ0bU3c_'.padEnd(43, 'x')
const NEXT_REFRESH_TOKEN = 'n3xtTok3n-'.padEnd(43, 'y')

const USER: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}

const session = (refreshToken: string): AuthSession => ({
  accessToken: 'eyJhbGciOiJSUzI1NiJ9.eyJyb2xlIjoidmlld2VyIn0.c2lnbmF0dXJl',
  accessTokenExpiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  refreshToken,
  refreshTokenExpiresAt: new Date(Date.now() + 30 * 24 * 3_600_000).toISOString(),
  user: USER,
})

let keys: TestKeys

beforeAll(() => {
  keys = generateTestKeys()
  Logger.overrideLogger(false)
})

/** Les cookies posés par la réponse, par nom : la valeur et les attributs. */
function cookies(response: Response): Record<string, { attributes: string; value: string }> {
  return Object.fromEntries(
    response.headers.getSetCookie().map((header) => {
      const [pair = '', ...attributes] = header.split(';').map((part) => part.trim())
      const [name = '', value = ''] = pair.split('=')

      return [name, { attributes: attributes.join('; '), value: decodeURIComponent(value) }]
    }),
  )
}

/** La gateway entière sur un port libre ; `reply` donne la réponse du faux client NATS. */
async function startGateway(
  reply: (subject: string, payload: unknown) => Observable<unknown> = () => of({}),
  { redirectUri = REDIRECT_URI } = {},
) {
  const send = vi.fn(reply)
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.forRoot({
        corsOrigins: [FRONT_URL],
        frontUrl: FRONT_URL,
        jwtPublicKeys: [keys.publicKey],
        natsUrl: 'nats://127.0.0.1:4222',
        twitch: { clientId: 'client-id', redirectUri },
      }),
    ],
  })
    .overrideProvider(NATS_CLIENT)
    .useValue({ close: vi.fn(), send, status: of('connected') })
    .compile()
  const app = moduleRef.createNestApplication({ logger: false })

  configureApp(app, { corsOrigins: [FRONT_URL], swagger: true })
  await app.listen(0, '127.0.0.1')
  const url = await app.getUrl()

  // `origin: null` : sans en-tête Origin, comme curl.
  const call = (
    path: string,
    {
      cookie,
      origin = FRONT_URL,
      ...init
    }: RequestInit & { cookie?: string; origin?: null | string } = {},
  ) =>
    fetch(`${url}${path}`, {
      ...init,
      headers: { ...(cookie ? { cookie } : {}), ...(origin === null ? {} : { origin }) },
      redirect: 'manual',
    })

  return { app, call, send, url }
}

describe('routes /auth', () => {
  let app: INestApplication | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  describe('GET /auth/twitch', () => {
    it('redirige vers Twitch avec un state égal au cookie hc_oauth_state', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call('/auth/twitch')

      expect(response.status).toBe(302)
      const location = new URL(response.headers.get('location') ?? '')
      expect(location.origin + location.pathname).toBe('https://id.twitch.tv/oauth2/authorize')
      expect(Object.fromEntries(location.searchParams)).toMatchObject({
        client_id: 'client-id',
        redirect_uri: REDIRECT_URI,
        response_type: 'code',
        scope: '',
      })
      const state = cookies(response).hc_oauth_state
      expect(state?.value).toMatch(/^[\w-]{43}$/)
      expect(location.searchParams.get('state')).toBe(state?.value)
      expect(state?.attributes).toMatch(/HttpOnly/)
      expect(state?.attributes).toMatch(/SameSite=Lax/)
      expect(state?.attributes).toMatch(/Path=\/auth\/twitch/)
      expect(state?.attributes).toMatch(/Max-Age=600/)
    })

    it('tire un state différent à chaque connexion', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const first = cookies(await gateway.call('/auth/twitch')).hc_oauth_state?.value
      const second = cookies(await gateway.call('/auth/twitch')).hc_oauth_state?.value

      expect(first).not.toBe(second)
    })
  })

  describe('GET /auth/twitch/callback', () => {
    const STATE = 'expected-state-value'
    let warn: MockInstance<Logger['warn']>

    beforeEach(() => {
      warn = vi.spyOn(Logger.prototype, 'warn')
    })

    afterEach(() => {
      warn.mockRestore()
    })

    /** Le message du seul warning journalisé, qui ne doit contenir ni le code ni le state. */
    const warning = () => {
      expect(warn).toHaveBeenCalledOnce()
      const message = String(warn.mock.calls[0]?.[0])
      expect(message).not.toContain('abc')
      expect(message).not.toContain(STATE)
      expect(message).not.toContain('tampered')

      return message
    }

    it.each([
      ['sans state', `?code=abc`, `hc_oauth_state=${STATE}`, /state différent/],
      ['sans cookie de state', `?code=abc&state=${STATE}`, undefined, /pas de cookie de state/],
      [
        'avec un state différent',
        `?code=abc&state=tampered-state-value`,
        `hc_oauth_state=${STATE}`,
        /state différent/,
      ],
      ['avec un state plus court', `?code=abc&state=x`, `hc_oauth_state=${STATE}`, /state/],
    ])(
      '%s → 302 ?login=error, sans appel NATS ni cookie de session, avec un warning',
      async (_label, query, cookie, message) => {
        const gateway = await startGateway()
        app = gateway.app

        const response = await gateway.call(`/auth/twitch/callback${query}`, { cookie })

        expect(response.status).toBe(302)
        expect(response.headers.get('location')).toBe(`${FRONT_URL}/?login=error`)
        expect(gateway.send).not.toHaveBeenCalled()
        expect(cookies(response).hc_refresh).toBeUndefined()
        expect(warning()).toMatch(message)
      },
    )

    it('code absent → ?login=error avec un warning, sans appel NATS', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call(`/auth/twitch/callback?state=${STATE}`, {
        cookie: `hc_oauth_state=${STATE}`,
      })

      expect(response.headers.get('location')).toBe(`${FRONT_URL}/?login=error`)
      expect(gateway.send).not.toHaveBeenCalled()
      expect(warning()).toMatch(/code absent ou hors format/)
    })

    it('refus sur Twitch (error=access_denied) → 302 ?login=cancelled', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call(
        `/auth/twitch/callback?error=access_denied&error_description=refus&state=${STATE}`,
        { cookie: `hc_oauth_state=${STATE}` },
      )

      expect(response.headers.get('location')).toBe(`${FRONT_URL}/?login=cancelled`)
      expect(gateway.send).not.toHaveBeenCalled()
    })

    it('session ouverte → cookie hc_refresh, retour au front, state effacé', async () => {
      const gateway = await startGateway(() => of({ session: session(REFRESH_TOKEN) }))
      app = gateway.app

      const response = await gateway.call(`/auth/twitch/callback?code=abc&state=${STATE}`, {
        cookie: `hc_oauth_state=${STATE}`,
      })

      expect(response.status).toBe(302)
      expect(response.headers.get('location')).toBe(FRONT_URL)
      expect(gateway.send).toHaveBeenCalledWith('auth.login', { code: 'abc' })
      const set = cookies(response)
      expect(set.hc_refresh?.value).toBe(REFRESH_TOKEN)
      expect(set.hc_refresh?.attributes).toMatch(/HttpOnly/)
      expect(set.hc_refresh?.attributes).toMatch(/SameSite=Lax/)
      expect(set.hc_refresh?.attributes).toMatch(/Path=\/auth(;|$)/)
      expect(set.hc_refresh?.attributes).not.toMatch(/Secure/)
      expect(set.hc_oauth_state?.value).toBe('')
      // Aucun token dans l'URL de retour.
      expect(response.headers.get('location')).not.toContain(REFRESH_TOKEN)
      expect(warn).not.toHaveBeenCalled()
    })

    it('laisse 10 s à auth.login, qui attend deux appels à Twitch', async () => {
      const request = vi.spyOn(NatsRequester.prototype, 'request')
      const gateway = await startGateway(() => of({ session: session(REFRESH_TOKEN) }))
      app = gateway.app

      await gateway.call(`/auth/twitch/callback?code=abc&state=${STATE}`, {
        cookie: `hc_oauth_state=${STATE}`,
      })

      expect(request).toHaveBeenCalledWith('auth.login', { code: 'abc' }, { timeoutMs: 10_000 })
      request.mockRestore()
    })

    it('code refusé (session nulle) → ?login=error, sans cookie de session', async () => {
      const gateway = await startGateway(() => of({ session: null }))
      app = gateway.app

      const response = await gateway.call(`/auth/twitch/callback?code=abc&state=${STATE}`, {
        cookie: `hc_oauth_state=${STATE}`,
      })

      expect(response.headers.get('location')).toBe(`${FRONT_URL}/?login=error`)
      expect(cookies(response).hc_refresh).toBeUndefined()
      expect(warning()).toMatch(/n’a pas pu échanger le code/)
    })

    it("révoque au mieux l'ancienne session du navigateur, sans bloquer la redirection", async () => {
      const gateway = await startGateway((subject) =>
        subject === 'auth.logout'
          ? throwError(() => new Error('NATS down'))
          : of({ session: session(NEXT_REFRESH_TOKEN) }),
      )
      app = gateway.app

      const response = await gateway.call(`/auth/twitch/callback?code=abc&state=${STATE}`, {
        cookie: `hc_oauth_state=${STATE}; hc_refresh=${REFRESH_TOKEN}`,
      })

      expect(response.headers.get('location')).toBe(FRONT_URL)
      expect(cookies(response).hc_refresh?.value).toBe(NEXT_REFRESH_TOKEN)
      await vi.waitFor(() => {
        expect(gateway.send).toHaveBeenCalledWith('auth.logout', { refreshToken: REFRESH_TOKEN })
      })
      await vi.waitFor(() => {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Ancienne session non révoquée'))
      })
    })

    it('limite le callback à 10 requêtes par minute, chacune pouvant coûter deux appels à Twitch', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const statuses: number[] = []

      for (let attempt = 0; attempt < 11; attempt++) {
        const response = await gateway.call('/auth/twitch/callback')
        statuses.push(response.status)
      }

      expect(statuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 302))
      expect(statuses[10]).toBe(429)
    })

    it('user-service en panne → ?login=error, pas une page 5xx', async () => {
      const gateway = await startGateway(() => throwError(() => new Error('NATS down')))
      app = gateway.app

      const response = await gateway.call(`/auth/twitch/callback?code=abc&state=${STATE}`, {
        cookie: `hc_oauth_state=${STATE}`,
      })

      expect(response.status).toBe(302)
      expect(response.headers.get('location')).toBe(`${FRONT_URL}/?login=error`)
    })

    it('Secure seulement quand TWITCH_REDIRECT_URI est en https', async () => {
      const gateway = await startGateway(() => of({ session: session(REFRESH_TOKEN) }), {
        redirectUri: 'https://api.hypeclip.example/auth/twitch/callback',
      })
      app = gateway.app

      const response = await gateway.call(`/auth/twitch/callback?code=abc&state=${STATE}`, {
        cookie: `hc_oauth_state=${STATE}`,
      })

      expect(cookies(response).hc_refresh?.attributes).toMatch(/Secure/)
    })
  })

  describe('POST /auth/refresh', () => {
    it('sans cookie → 401, sans appel NATS', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call('/auth/refresh', { method: 'POST' })

      expect(response.status).toBe(401)
      expect(gateway.send).not.toHaveBeenCalled()
    })

    it('session renouvelée → 200 sans refresh token dans le corps, nouveau cookie', async () => {
      const renewed = session(NEXT_REFRESH_TOKEN)
      const gateway = await startGateway(() => of({ session: renewed }))
      app = gateway.app

      const response = await gateway.call('/auth/refresh', {
        cookie: `hc_refresh=${REFRESH_TOKEN}`,
        method: 'POST',
      })

      expect(response.status).toBe(200)
      expect(gateway.send).toHaveBeenCalledWith('auth.refresh', { refreshToken: REFRESH_TOKEN })
      const body = (await response.json()) as Record<string, unknown>
      expect(body).toEqual({
        accessToken: renewed.accessToken,
        accessTokenExpiresAt: renewed.accessTokenExpiresAt,
        user: USER,
      })
      expect(JSON.stringify(body)).not.toContain(NEXT_REFRESH_TOKEN)
      expect(cookies(response).hc_refresh?.value).toBe(NEXT_REFRESH_TOKEN)
    })

    it('session nulle → 401 et cookie effacé', async () => {
      const gateway = await startGateway(() => of({ session: null }))
      app = gateway.app

      const response = await gateway.call('/auth/refresh', {
        cookie: `hc_refresh=${REFRESH_TOKEN}`,
        method: 'POST',
      })

      expect(response.status).toBe(401)
      expect(cookies(response).hc_refresh?.value).toBe('')
    })

    it('cookie hors format → 401 et cookie effacé, sans appel NATS', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call('/auth/refresh', {
        cookie: 'hc_refresh=pas-un-token',
        method: 'POST',
      })

      expect(response.status).toBe(401)
      expect(cookies(response).hc_refresh?.value).toBe('')
      expect(gateway.send).not.toHaveBeenCalled()
    })

    it('autorise le front à envoyer ses cookies (CORS avec credentials)', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call('/auth/refresh', { method: 'POST' })

      expect(response.headers.get('access-control-allow-origin')).toBe(FRONT_URL)
      expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    })

    it("ne renvoie pas une origine hors de GATEWAY_CORS_ORIGINS dans l'en-tête CORS", async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call('/auth/refresh', {
        headers: { 'access-control-request-method': 'POST' },
        method: 'OPTIONS',
        origin: 'https://evil.example',
      })

      expect(response.headers.get('access-control-allow-origin')).toBeNull()
    })
  })

  describe('origine des POST /auth/*', () => {
    it.each(['/auth/refresh', '/auth/logout'])(
      '%s depuis une autre origine du même site → 403, sans appel NATS ni cookie touché',
      async (path) => {
        const gateway = await startGateway()
        app = gateway.app

        const response = await gateway.call(path, {
          cookie: `hc_refresh=${REFRESH_TOKEN}`,
          method: 'POST',
          origin: 'http://localhost:8080',
        })

        expect(response.status).toBe(403)
        expect(gateway.send).not.toHaveBeenCalled()
        expect(cookies(response).hc_refresh).toBeUndefined()
      },
    )

    it('passe sans en-tête Origin (curl) et depuis la gateway elle-même (Swagger)', async () => {
      const gateway = await startGateway(() => of({ revoked: true }))
      app = gateway.app

      const withoutOrigin = await gateway.call('/auth/logout', { method: 'POST', origin: null })
      const fromSwagger = await gateway.call('/auth/logout', {
        method: 'POST',
        origin: new URL(gateway.url).origin,
      })

      expect(withoutOrigin.status).toBe(204)
      expect(fromSwagger.status).toBe(204)
    })
  })

  describe('POST /auth/logout', () => {
    it('révoque la session, efface le cookie, 204', async () => {
      const gateway = await startGateway(() => of({ revoked: true }))
      app = gateway.app

      const response = await gateway.call('/auth/logout', {
        cookie: `hc_refresh=${REFRESH_TOKEN}`,
        method: 'POST',
      })

      expect(response.status).toBe(204)
      expect(gateway.send).toHaveBeenCalledWith('auth.logout', { refreshToken: REFRESH_TOKEN })
      expect(cookies(response).hc_refresh?.value).toBe('')
    })

    it('sans cookie → 204, sans appel NATS', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.call('/auth/logout', { method: 'POST' })

      expect(response.status).toBe(204)
      expect(gateway.send).not.toHaveBeenCalled()
    })

    it('user-service en panne → erreur, mais le cookie est effacé quand même', async () => {
      const gateway = await startGateway(() => throwError(() => new Error('NATS down')))
      app = gateway.app

      const response = await gateway.call('/auth/logout', {
        cookie: `hc_refresh=${REFRESH_TOKEN}`,
        method: 'POST',
      })

      expect(response.status).toBe(503)
      expect(cookies(response).hc_refresh?.value).toBe('')
    })
  })

  it('documente les routes /auth dans Swagger, avec le cookie de session', async () => {
    const gateway = await startGateway()
    app = gateway.app

    const response = await gateway.call('/docs-json')
    const document = (await response.json()) as {
      components: { securitySchemes: Record<string, unknown> }
      paths: Record<string, unknown>
    }

    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(['/auth/twitch', '/auth/refresh', '/auth/logout']),
    )
    const responses = (path: string) =>
      Object.keys(
        (document.paths[path] as { post: { responses: Record<string, unknown> } }).post.responses,
      )
    expect(responses('/auth/refresh')).toEqual(
      expect.arrayContaining(['200', '401', '403', '429', '503', '504']),
    )
    expect(responses('/auth/logout')).toEqual(
      expect.arrayContaining(['204', '403', '429', '503', '504']),
    )
    expect(document.components.securitySchemes.hc_refresh).toMatchObject({
      in: 'cookie',
      name: 'hc_refresh',
      type: 'apiKey',
    })
  })
})
