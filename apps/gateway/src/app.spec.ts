import { Roles } from '@hypeclip/auth'
import { type Clip, type ClipListResponse } from '@hypeclip/contracts'
import { Controller, Get, type INestApplication, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { type Observable, of, throwError } from 'rxjs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { AppModule, RATE_LIMIT } from './app.module'
import { configureApp } from './configure-app'
import { NATS_CLIENT } from './nats/nats-requester'
import { generateTestKeys, signTestToken, type TestKeys, VIEWER } from './testing/tokens'

const CLIP: Clip = {
  channelId: '1234',
  channelLogin: 'some_streamer',
  clipId: 'AwkwardClipId',
  confirmedAt: '2026-12-07T09:30:00.000Z',
  momentId: '3f2a9c10-1111-4222-8333-0123456789ab',
  url: 'https://clips.twitch.tv/AwkwardClipId',
}
const PAGE: ClipListResponse = { clips: [CLIP], nextCursor: 'bmV4dA' }

/** Une route réservée aux admins, pour vérifier RolesGuard dans l'application. */
@Controller('test-admin')
class AdminOnlyController {
  @Get()
  @Roles('admin')
  get() {
    return { ok: true }
  }
}

@Module({ controllers: [AdminOnlyController] })
class AdminOnlyModule {}

let keys: TestKeys

beforeAll(() => {
  keys = generateTestKeys()
})

/** La gateway entière sur un port libre, avec un faux client NATS connecté. */
async function startGateway({
  reply = of<unknown>(PAGE),
  swagger = true,
}: { reply?: Observable<unknown>; swagger?: boolean } = {}) {
  const send = vi.fn(() => reply)
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.forRoot({
        corsOrigins: ['http://localhost:5173'],
        frontUrl: 'http://localhost:5173',
        jwtPublicKeys: [keys.publicKey],
        natsUrl: 'nats://127.0.0.1:4222',
        twitch: {
          clientId: 'client-id',
          redirectUri: 'http://localhost:3000/auth/twitch/callback',
        },
      }),
      AdminOnlyModule,
    ],
  })
    .overrideProvider(NATS_CLIENT)
    .useValue({ close: vi.fn(), send, status: of('connected') })
    .compile()
  const app = moduleRef.createNestApplication({ logger: false })

  configureApp(app, { corsOrigins: ['http://localhost:5173'], swagger })
  await app.listen(0, '127.0.0.1')
  const url = await app.getUrl()

  const get = (path: string, token?: string) =>
    fetch(`${url}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })

  return {
    app,
    get,
    send,
    /** Le code HTTP de la réponse à `GET path`. */
    status: async (path: string, token?: string) => {
      const response = await get(path, token)

      return response.status
    },
  }
}

describe('gateway', () => {
  let app: INestApplication | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  describe('GET /clips', () => {
    it('relaie la première page du fil global vers clip.list, 20 clips par défaut', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.get('/clips')

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(PAGE)
      expect(gateway.send).toHaveBeenCalledWith('clip.list', { limit: 20 })
    })

    it('transmet le filtre de chaîne, le curseur et la taille de page', async () => {
      const gateway = await startGateway()
      app = gateway.app

      await gateway.get('/clips?channelLogin=some_streamer&cursor=bmV4dA&limit=5')

      expect(gateway.send).toHaveBeenCalledWith('clip.list', {
        channelLogin: 'some_streamer',
        cursor: 'bmV4dA',
        limit: 5,
      })
    })

    it.each([['channelLogin='], ['cursor='], ['channelLogin=&cursor=']])(
      'traite un paramètre vide comme absent : ?%s donne le fil global',
      async (query) => {
        const gateway = await startGateway()
        app = gateway.app

        const response = await gateway.get(`/clips?${query}`)

        expect(response.status).toBe(200)
        expect(gateway.send).toHaveBeenCalledWith('clip.list', { limit: 20 })
      },
    )

    it('ne renvoie au client que le message et le chemin des champs refusés par le service', async () => {
      const error = {
        code: 'INVALID_REQUEST',
        issues: [{ input: 'bmV4dA', message: 'curseur illisible', path: 'cursor' }],
        subject: 'clip.list',
      }
      const gateway = await startGateway({ reply: throwError(() => error) })
      app = gateway.app

      const response = await gateway.get('/clips?cursor=bmV4dA')

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'Bad Request',
        issues: [{ message: 'curseur illisible', path: 'cursor' }],
        message: 'Requête refusée',
        statusCode: 400,
      })
    })

    it.each([
      ['limit=0'],
      ['limit=51'],
      ['limit=abc'],
      ['channelLogin=Some_Streamer'],
      ['cursor=a%2Fb'],
      ['limit=1&limit=2'],
    ])('répond 400 sans appeler le service pour ?%s', async (query) => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.get(`/clips?${query}`)

      expect(response.status).toBe(400)
      expect(gateway.send).not.toHaveBeenCalled()
    })

    it('est public : un token invalide ne bloque pas le fil', async () => {
      const gateway = await startGateway()
      app = gateway.app

      expect(await gateway.status('/clips', 'a.b.c')).toBe(200)
    })
  })

  describe('vérification des JWT', () => {
    it('répond 401 sans token sur une route protégée', async () => {
      const gateway = await startGateway()
      app = gateway.app

      expect(await gateway.status('/me')).toBe(401)
    })

    it('répond 401 avec un token signé par une autre clé', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const token = signTestToken(generateTestKeys().privateKey)

      expect(await gateway.status('/me', token)).toBe(401)
    })

    it('renvoie les claims d’un token valide', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.get('/me', signTestToken(keys.privateKey))

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(VIEWER)
    })

    it('répond 403 si le rôle ne convient pas, 200 sinon', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const viewer = signTestToken(keys.privateKey)
      const admin = signTestToken(keys.privateKey, { ...VIEWER, role: 'admin' })

      expect(await gateway.status('/test-admin', viewer)).toBe(403)
      expect(await gateway.status('/test-admin', admin)).toBe(200)
    })
  })

  describe('limite de débit', () => {
    it(`répond 429 au-delà de ${RATE_LIMIT.limit} requêtes par minute sur une route`, async () => {
      const gateway = await startGateway()
      app = gateway.app

      for (let index = 0; index < RATE_LIMIT.limit; index++) {
        expect(await gateway.status('/clips')).toBe(200)
      }

      const limited = await gateway.get('/clips')

      expect(limited.status).toBe(429)
      expect(limited.headers.get('retry-after')).toMatch(/^\d+$/)
      // Compteur par route : les autres routes restent servies, /health n'est jamais limitée.
      expect(await gateway.status('/me')).toBe(401)
      expect(await gateway.status('/health')).toBe(200)
    })

    it('freine aussi une rafale de tokens invalides', async () => {
      const gateway = await startGateway()
      app = gateway.app

      for (let index = 0; index < RATE_LIMIT.limit; index++) {
        expect(await gateway.status('/me', 'a.b.c')).toBe(401)
      }

      expect(await gateway.status('/me', 'a.b.c')).toBe(429)
    })
  })

  describe('Swagger', () => {
    it('documente les routes, leurs paramètres et le token', async () => {
      const gateway = await startGateway()
      app = gateway.app

      const response = await gateway.get('/docs-json')
      const document = (await response.json()) as {
        components: { securitySchemes: Record<string, unknown> }
        paths: Record<string, { get: { parameters?: { name: string }[] } }>
      }

      expect(response.status).toBe(200)
      expect(Object.keys(document.paths)).toEqual(expect.arrayContaining(['/clips', '/me']))
      expect(document.paths['/health']).toBeUndefined()
      expect(document.paths['/clips']?.get.parameters?.map(({ name }) => name).toSorted()).toEqual([
        'channelLogin',
        'cursor',
        'limit',
      ])
      expect(document.components.securitySchemes).toHaveProperty('bearer')
    })

    it('sert l’interface sur /docs', async () => {
      const gateway = await startGateway()
      app = gateway.app

      expect(await gateway.status('/docs')).toBe(200)
    })

    it('n’est pas servi quand GATEWAY_SWAGGER le désactive', async () => {
      const gateway = await startGateway({ swagger: false })
      app = gateway.app

      expect(await gateway.status('/docs')).toBe(404)
      expect(await gateway.status('/docs-json')).toBe(404)
    })
  })

  it('autorise le front en CORS', async () => {
    const gateway = await startGateway()
    app = gateway.app

    const response = await fetch(`${await gateway.app.getUrl()}/clips`, {
      headers: { origin: 'http://localhost:5173' },
    })

    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    // Le front lit `Retry-After` sur un 429.
    expect(response.headers.get('access-control-expose-headers')).toBe('Retry-After')
  })
})
