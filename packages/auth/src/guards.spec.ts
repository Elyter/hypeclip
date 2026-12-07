import 'reflect-metadata'
import {
  Controller,
  type ExecutionContext,
  Get,
  type INestApplication,
  UseGuards,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AuthModule } from './auth.module.js'
import { CurrentUser, Public, Roles } from './decorators.js'
import { JwtAuthGuard } from './jwt-auth.guard.js'
import { loadPrivateKey, loadPublicKey } from './keys.js'
import { RolesGuard } from './roles.guard.js'
import { generateTestKeys } from './test-keys.js'
import { type AccessTokenClaims, signAccessToken } from './tokens.js'

const pems = generateTestKeys()
const privateKey = loadPrivateKey(pems.privateKey)
const USER_ID = '019af0c2-6b1e-7c3a-9d4e-0123456789ab'

const tokenFor = (role: AccessTokenClaims['role']) =>
  signAccessToken({ role, sub: USER_ID }, privateKey)

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
class TestController {
  @Get('admin')
  @Roles('admin')
  admin() {
    return { ok: true }
  }

  @Get('me')
  me(@CurrentUser() user: AccessTokenClaims) {
    return user
  }

  @Get('public')
  @Public()
  open() {
    return { ok: true }
  }

  @Get('staff')
  @Roles('admin', 'streamer')
  staff() {
    return { ok: true }
  }
}

describe('JwtAuthGuard et RolesGuard', () => {
  let app: INestApplication
  let baseUrl: string

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TestController],
      imports: [AuthModule.forRoot({ publicKeys: [loadPublicKey(pems.publicKey)] })],
    }).compile()

    app = moduleRef.createNestApplication({ logger: false })
    await app.listen(0, '127.0.0.1')
    baseUrl = await app.getUrl()
  })

  afterAll(async () => {
    await app?.close()
  })

  const request = (path: string, token?: string, scheme = 'Bearer') =>
    fetch(`${baseUrl}${path}`, { headers: token ? { authorization: `${scheme} ${token}` } : {} })

  const statusOf = async (path: string, token?: string) => {
    const response = await request(path, token)

    return response.status
  }

  it('laisse passer une route @Public() sans token', async () => {
    expect(await statusOf('/public')).toBe(200)
  })

  it('répond 401 sans token', async () => {
    expect(await statusOf('/me')).toBe(401)
  })

  it('répond 401 avec un token invalide', async () => {
    const other = loadPrivateKey(generateTestKeys().privateKey)

    expect(await statusOf('/me', 'a.b.c')).toBe(401)
    expect(await statusOf('/me', signAccessToken({ role: 'admin', sub: USER_ID }, other))).toBe(401)
  })

  it('accepte le schéma Bearer quelle que soit sa casse', async () => {
    const response = await request('/me', tokenFor('viewer'), 'bearer')

    expect(response.status).toBe(200)
  })

  it("répond 401 si l'en-tête n'est pas au format Bearer", async () => {
    const response = await request('/me', tokenFor('admin'), 'Basic')

    expect(response.status).toBe(401)
  })

  it('fournit les claims du token à @CurrentUser()', async () => {
    const response = await request('/me', tokenFor('viewer'))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ role: 'viewer', sub: USER_ID })
  })

  it('autorise un rôle listé dans @Roles()', async () => {
    expect(await statusOf('/admin', tokenFor('admin'))).toBe(200)
    expect(await statusOf('/staff', tokenFor('streamer'))).toBe(200)
  })

  it('répond 403 à un rôle absent de @Roles()', async () => {
    expect(await statusOf('/admin', tokenFor('streamer'))).toBe(403)
    expect(await statusOf('/staff', tokenFor('viewer'))).toBe(403)
  })
})

describe('hors HTTP', () => {
  const reflector = new Reflector()
  const wsContext = (handler: (...args: never[]) => unknown) =>
    ({
      getClass: () => TestController,
      getHandler: () => handler,
      getType: () => 'ws',
      switchToHttp: () => {
        throw new Error('contexte HTTP lu hors HTTP')
      },
    }) as unknown as ExecutionContext

  /* eslint-disable @typescript-eslint/unbound-method -- seule la référence sert, pour lire les métadonnées */
  const { admin, me, open } = TestController.prototype
  /* eslint-enable @typescript-eslint/unbound-method */

  it('JwtAuthGuard refuse sans lire de token', () => {
    const guard = new JwtAuthGuard({ publicKeys: [loadPublicKey(pems.publicKey)] }, reflector)

    expect(guard.canActivate(wsContext(me))).toBe(false)
  })

  it('JwtAuthGuard laisse passer une route @Public()', () => {
    const guard = new JwtAuthGuard({ publicKeys: [loadPublicKey(pems.publicKey)] }, reflector)

    expect(guard.canActivate(wsContext(open))).toBe(true)
  })

  it('RolesGuard refuse une route avec @Roles()', () => {
    expect(new RolesGuard(reflector).canActivate(wsContext(admin))).toBe(false)
  })
})
