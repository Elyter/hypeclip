import { loadPrivateKey } from '@hypeclip/auth'
import { type User } from '@hypeclip/contracts'
import { generateKeyPairSync, randomInt, randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { type UserServiceConfig } from '../config'
import { PrismaService } from '../prisma/prisma.service'
import { TokenService } from '../tokens/token.service'
import { toUser, type UsersService } from '../users/users.service'
import { hashRefreshToken } from './refresh-token'
import { RefreshTokenStore } from './refresh-token.store'
import { SessionService } from './session.service'

// Test d'intégration : il demande le Postgres de docker-compose (`pnpm stack`), migré
// (`prisma migrate deploy`). DATABASE_URL pour en viser un autre.
const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://identity_svc:identity-dev@127.0.0.1:5432/hypeclip?schema=identity'

/** Nombre d'essais des scénarios concurrents : une course se gagne rarement du premier coup. */
const ROUNDS = 40

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})

describe('SessionService sur Postgres', () => {
  const config = {
    databaseUrl: DATABASE_URL,
    jwtPrivateKey: loadPrivateKey(privateKey),
  } as UserServiceConfig
  const prisma = new PrismaService(config)
  const users: User[] = []
  let service: SessionService
  let user: User

  beforeAll(async () => {
    await prisma.$connect()
  })

  afterAll(async () => {
    // Les refresh tokens partent avec leur compte (ON DELETE CASCADE).
    await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } })
    await prisma.$disconnect()
  })

  beforeEach(async () => {
    // Seule l'horloge de Date est simulée : pg et Prisma gardent leurs vrais timers.
    vi.useFakeTimers({ now: new Date(), toFake: ['Date'] })
    const row = await prisma.user.create({
      data: {
        displayName: 'Some_Streamer',
        login: 'some_streamer',
        twitchId: String(randomInt(1, 2 ** 47)),
      },
    })
    user = toUser(row)
    users.push(user)

    const usersService = { findById: () => Promise.resolve(user) }
    service = new SessionService(
      new RefreshTokenStore(prisma),
      usersService as unknown as UsersService,
      new TokenService(config),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** Tokens de la famille de `token` encore utilisables : ni révoqués, ni utilisés. */
  async function liveTokens(token: string): Promise<number> {
    const row = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(token) },
    })

    return prisma.refreshToken.count({
      where: { familyId: row.familyId, revokedAt: null, usedAt: null },
    })
  }

  /** Le refresh token d'une nouvelle connexion. */
  async function openToken(): Promise<string> {
    const session = await service.open(user)

    return session.refreshToken
  }

  /** Le refresh token émis en renouvelant `token`, ou `''` si le renouvellement est refusé. */
  async function renewToken(token: string): Promise<string> {
    const session = await service.refresh(token)

    return session?.refreshToken ?? ''
  }

  /** Les étapes 1 à 3 de #59 : le voleur obtient T2 par la grâce, puis le renouvelle en T3. */
  async function stealAfterRotation() {
    const t0 = await openToken()
    const t1 = await service.refresh(t0)
    vi.setSystemTime(Date.now() + 10_000)
    const t2 = await service.refresh(t0)
    const t3 = await service.refresh(t2?.refreshToken ?? '')

    expect([t1, t2, t3]).not.toContain(null)

    return { t1: t1?.refreshToken ?? '', t3: t3?.refreshToken ?? '' }
  }

  it('un token écarté par une rotation, présenté de nouveau, révoque toute la famille', async () => {
    const { t1, t3 } = await stealAfterRotation()

    await expect(service.refresh(t1)).resolves.toBeNull()

    await expect(service.refresh(t3)).resolves.toBeNull()
    expect(await liveTokens(t3)).toBe(0)
  })

  it('la déconnexion avec un token écarté coupe aussi le voleur', async () => {
    const { t1, t3 } = await stealAfterRotation()

    await expect(service.logout(t1)).resolves.toBe(true)

    await expect(service.refresh(t3)).resolves.toBeNull()
    expect(await liveTokens(t3)).toBe(0)
  })

  it('la déconnexion révoque la famille même si le token présenté était déjà révoqué', async () => {
    const opened = await service.open(user)
    await prisma.refreshToken.update({
      data: { revokedAt: new Date() },
      where: { tokenHash: hashRefreshToken(opened.refreshToken) },
    })
    const sibling = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(opened.refreshToken) },
    })
    await prisma.refreshToken.create({
      data: {
        expiresAt: sibling.expiresAt,
        familyId: sibling.familyId,
        tokenHash: hashRefreshToken(randomUUID()),
        userId: user.id,
      },
    })

    await expect(service.logout(opened.refreshToken)).resolves.toBe(true)

    expect(await liveTokens(opened.refreshToken)).toBe(0)
  })

  it('une déconnexion concurrente d’une rotation ou d’une grâce n’est jamais annulée', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const t0 = await openToken()
      const t1 = await renewToken(t0)

      // Une grâce (t0), une rotation (t1) et la déconnexion, en même temps.
      await Promise.all([service.refresh(t0), service.refresh(t1), service.logout(t1)])

      expect(await liveTokens(t0), `essai ${String(round)}`).toBe(0)
    }
  })

  it('des renouvellements simultanés du même token font une seule rotation', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const t0 = await openToken()

      const sessions = await Promise.all([
        service.refresh(t0),
        service.refresh(t0),
        service.refresh(t0),
      ])

      expect(sessions).not.toContain(null)
      // Une rotation, puis deux grâces : t0 n'a qu'un remplaçant, les autres sont des grâces.
      const rotated = await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashRefreshToken(t0) },
      })
      expect(rotated.replacedById).not.toBeNull()
      expect(await liveTokens(t0)).toBe(3)

      // La rotation suivante ne laisse qu'un token actif : les autres sont écartés.
      const kept = await renewToken(sessions[0]?.refreshToken ?? '')
      expect(await liveTokens(t0)).toBe(1)
      await expect(service.refresh(sessions[1]?.refreshToken ?? '')).resolves.toBeNull()
      // Présenter un token écarté révoque la famille, y compris le token gardé.
      await expect(service.refresh(kept)).resolves.toBeNull()
    }
  })

  it('une grâce n’émet plus rien une fois le remplaçant renouvelé', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const t0 = await openToken()
      const t1 = await renewToken(t0)

      // Des grâces de t0 et la rotation de t1 en même temps. Une grâce passée avant la rotation voit
      // son token écarté par elle ; une grâce arrivée après est une réutilisation (t1 a servi), qui
      // révoque la famille. Il ne reste jamais plus d'un token actif.
      await Promise.all([
        service.refresh(t0),
        service.refresh(t0),
        service.refresh(t1),
        service.refresh(t0),
        service.refresh(t0),
      ])

      expect(await liveTokens(t0), `essai ${String(round)}`).toBeLessThanOrEqual(1)
    }
  })
})
