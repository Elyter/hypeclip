import { loadPrivateKey, loadPublicKey, verifyAccessToken } from '@hypeclip/auth'
import { type User } from '@hypeclip/contracts'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type UserServiceConfig } from '../config'
import { TokenService } from '../tokens/token.service'
import { type UsersService } from '../users/users.service'
import { hashRefreshToken } from './refresh-token'
import { type RefreshTokenStore, type StoredRefreshToken } from './refresh-token.store'
import { SessionService } from './session.service'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})
const PUBLIC_KEY = loadPublicKey(publicKey)

const NOW = new Date('2026-12-07T12:00:00.000Z')

const USER: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}

type Row = StoredRefreshToken & { tokenHash: string }

/**
 * Stockage en mémoire qui respecte le contrat de RefreshTokenStore, y compris le `null` de
 * `rotate` quand un autre renouvellement a réclamé le token d'abord.
 */
class MemoryStore {
  /** Simule un renouvellement concurrent qui gagne la prochaine rotation. */
  loseNextRotation = false
  readonly rows: Row[] = []

  /** La ligne d'un token en clair. */
  byToken(token: string): Row | undefined {
    return this.rows.find((row) => row.tokenHash === hashRefreshToken(token))
  }

  create(data: { expiresAt: Date; familyId: string; tokenHash: string; userId: string }) {
    const row: Row = {
      ...data,
      id: randomUUID(),
      replacedById: null,
      revokedAt: null,
      usedAt: null,
    }
    this.rows.push(row)

    return Promise.resolve(this.public(row))
  }

  findByHash(tokenHash: string) {
    const row = this.rows.find((candidate) => candidate.tokenHash === tokenHash)

    return Promise.resolve(row ? this.public(row) : null)
  }

  findById(id: string) {
    const row = this.rows.find((candidate) => candidate.id === id)

    return Promise.resolve(row ? this.public(row) : null)
  }

  revokeFamily(familyId: string, now: Date) {
    const rows = this.rows.filter((row) => row.familyId === familyId && !row.revokedAt)

    for (const row of rows) {
      row.revokedAt = now
    }

    return Promise.resolve(rows.length)
  }

  async rotate(old: StoredRefreshToken, next: { expiresAt: Date; tokenHash: string }, now: Date) {
    const row = this.row(old.id)

    if (this.loseNextRotation) {
      this.loseNextRotation = false
      // L'autre requête a réclamé le token et émis son remplaçant.
      const winner = await this.create({
        ...next,
        familyId: row.familyId,
        tokenHash: 'winner',
        userId: row.userId,
      })
      row.usedAt = now
      row.replacedById = winner.id

      return null
    }

    if (row.usedAt || row.revokedAt || row.expiresAt <= now) {
      return null
    }

    const created = await this.create({ ...next, familyId: row.familyId, userId: row.userId })
    row.usedAt = now
    row.replacedById = created.id

    for (const other of this.rows) {
      if (
        other.familyId === row.familyId &&
        other.id !== created.id &&
        !other.usedAt &&
        !other.revokedAt
      ) {
        other.revokedAt = now
      }
    }

    return created
  }

  private public(row: Row): StoredRefreshToken {
    const { expiresAt, familyId, id, replacedById, revokedAt, usedAt, userId } = row

    return { expiresAt, familyId, id, replacedById, revokedAt, usedAt, userId }
  }

  private row(id: string): Row {
    const row = this.rows.find((candidate) => candidate.id === id)

    if (!row) {
      throw new Error(`ligne ${id} inconnue`)
    }

    return row
  }
}

/** Avance l'horloge simulée de `ms`. */
function advance(ms: number) {
  vi.setSystemTime(Date.now() + ms)
}

describe('SessionService', () => {
  let store: MemoryStore
  let user: null | User
  let service: SessionService

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    store = new MemoryStore()
    user = USER
    const users = { findById: vi.fn(() => Promise.resolve(user)) }
    const config = { jwtPrivateKey: loadPrivateKey(privateKey) } as UserServiceConfig

    service = new SessionService(
      store as unknown as RefreshTokenStore,
      users as unknown as UsersService,
      new TokenService(config),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('open', () => {
    it("porte un access token vérifiable, un refresh token de 43 caractères et l'utilisateur", async () => {
      const session = await service.open(USER)

      expect(verifyAccessToken(session.accessToken, PUBLIC_KEY)).toEqual({
        role: 'viewer',
        sub: USER.id,
      })
      expect(session.refreshToken).toMatch(/^[\w-]{43}$/)
      expect(session.user).toEqual(USER)
      expect(session.accessTokenExpiresAt).toBe('2026-12-07T12:15:00.000Z')
      expect(session.refreshTokenExpiresAt).toBe('2027-01-06T12:00:00.000Z')
    })

    it("seule l'empreinte du refresh token est stockée", async () => {
      const session = await service.open(USER)

      expect(store.rows).toHaveLength(1)
      expect(JSON.stringify(store.rows)).not.toContain(session.refreshToken)
      expect(store.byToken(session.refreshToken)).toMatchObject({ userId: USER.id })
    })

    it('ouvre une nouvelle famille à chaque connexion', async () => {
      const first = await service.open(USER)
      const second = await service.open(USER)

      expect(store.byToken(first.refreshToken)?.familyId).not.toBe(
        store.byToken(second.refreshToken)?.familyId,
      )
    })
  })

  describe('refresh', () => {
    it('rotation : l’ancien token est marqué utilisé, un nouveau est émis dans la même famille', async () => {
      const opened = await service.open(USER)
      advance(60_000)

      const refreshed = await service.refresh(opened.refreshToken)

      expect(refreshed?.refreshToken).not.toBe(opened.refreshToken)
      const old = store.byToken(opened.refreshToken)
      const next = store.byToken(refreshed?.refreshToken ?? '')
      expect(old?.usedAt).toEqual(new Date(NOW.getTime() + 60_000))
      expect(old?.replacedById).toBe(next?.id)
      expect(next?.familyId).toBe(old?.familyId)
      expect(refreshed?.refreshTokenExpiresAt).toBe('2027-01-06T12:01:00.000Z')
    })

    it("l'access token porte le rôle actuel de l'utilisateur en base", async () => {
      const opened = await service.open(USER)
      user = { ...USER, role: 'admin' }

      const refreshed = await service.refresh(opened.refreshToken)

      expect(verifyAccessToken(refreshed?.accessToken ?? '', PUBLIC_KEY).role).toBe('admin')
      expect(refreshed?.user.role).toBe('admin')
    })

    it('un second renouvellement du même token dans les 30 s reçoit une session sans révoquer', async () => {
      const opened = await service.open(USER)
      const first = await service.refresh(opened.refreshToken)
      advance(10_000)

      const second = await service.refresh(opened.refreshToken)

      expect(second).not.toBeNull()
      expect(second?.refreshToken).not.toBe(first?.refreshToken)
      expect(store.rows.every((row) => !row.revokedAt)).toBe(true)
      // Les deux remplaçants renouvellent encore : le navigateur a gardé l'un des deux cookies.
      await expect(service.refresh(second?.refreshToken ?? '')).resolves.not.toBeNull()
    })

    it('rotation perdue (course) retombe sur la grâce', async () => {
      const opened = await service.open(USER)
      store.loseNextRotation = true

      const refreshed = await service.refresh(opened.refreshToken)

      expect(refreshed).not.toBeNull()
      expect(store.rows.every((row) => !row.revokedAt)).toBe(true)
    })

    it('réutilisation après 30 s : toute la famille est révoquée, y compris le dernier token', async () => {
      const opened = await service.open(USER)
      const latest = await service.refresh(opened.refreshToken)
      advance(31_000)

      await expect(service.refresh(opened.refreshToken)).resolves.toBeNull()

      expect(store.rows.every((row) => row.revokedAt)).toBe(true)
      await expect(service.refresh(latest?.refreshToken ?? '')).resolves.toBeNull()
    })

    it('après une grâce, la rotation suivante révoque le token orphelin', async () => {
      const opened = await service.open(USER)
      const orphan = await service.refresh(opened.refreshToken)
      const kept = await service.refresh(opened.refreshToken)

      const next = await service.refresh(kept?.refreshToken ?? '')

      expect(next).not.toBeNull()
      expect(store.byToken(orphan?.refreshToken ?? '')?.revokedAt).not.toBeNull()
      await expect(service.refresh(orphan?.refreshToken ?? '')).resolves.toBeNull()
      // Le token orphelin est seulement écarté : le reste de la famille vit toujours.
      await expect(service.refresh(next?.refreshToken ?? '')).resolves.not.toBeNull()
    })

    it('token inconnu, expiré ou révoqué → null', async () => {
      await expect(service.refresh('x'.repeat(43))).resolves.toBeNull()

      const expired = await service.open(USER)
      advance(30 * 24 * 60 * 60 * 1000)
      await expect(service.refresh(expired.refreshToken)).resolves.toBeNull()

      const revoked = await service.open(USER)
      await service.logout(revoked.refreshToken)
      await expect(service.refresh(revoked.refreshToken)).resolves.toBeNull()
    })

    it('compte supprimé → null', async () => {
      const opened = await service.open(USER)
      user = null

      await expect(service.refresh(opened.refreshToken)).resolves.toBeNull()
    })
  })

  describe('logout', () => {
    it('révoque la famille : le token et son remplaçant ne renouvellent plus', async () => {
      const opened = await service.open(USER)
      const refreshed = await service.refresh(opened.refreshToken)

      await expect(service.logout(refreshed?.refreshToken ?? '')).resolves.toBe(true)

      await expect(service.refresh(refreshed?.refreshToken ?? '')).resolves.toBeNull()
      await expect(service.refresh(opened.refreshToken)).resolves.toBeNull()
    })

    it("ne touche pas aux autres connexions de l'utilisateur", async () => {
      const phone = await service.open(USER)
      const laptop = await service.open(USER)

      await service.logout(phone.refreshToken)

      await expect(service.refresh(laptop.refreshToken)).resolves.not.toBeNull()
    })

    it('token inconnu → false, sans erreur', async () => {
      await expect(service.logout('x'.repeat(43))).resolves.toBe(false)
    })

    it('deux fois → true puis false', async () => {
      const opened = await service.open(USER)

      await expect(service.logout(opened.refreshToken)).resolves.toBe(true)
      await expect(service.logout(opened.refreshToken)).resolves.toBe(false)
    })
  })
})
