import { describe, expect, it, vi } from 'vitest'

import { type PrismaService } from '../prisma/prisma.service'
import { RefreshTokenStore, type StoredRefreshToken } from './refresh-token.store'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const LATER = new Date('2027-01-06T12:00:00.000Z')

const OLD: StoredRefreshToken = {
  expiresAt: LATER,
  familyId: '019af0c2-0000-7000-8000-00000000fa01',
  id: '019af0c2-0000-7000-8000-000000000001',
  replacedById: null,
  revokedAt: null,
  usedAt: null,
  userId: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
}
const CREATED: StoredRefreshToken = { ...OLD, id: '019af0c2-0000-7000-8000-000000000002' }

/** Faux Prisma : `$transaction(fn)` appelle `fn` avec le même client. */
function setup(claimed: number) {
  const refreshToken = {
    create: vi.fn(() => Promise.resolve(CREATED)),
    update: vi.fn(() => Promise.resolve(OLD)),
    updateMany: vi.fn(() => Promise.resolve({ count: claimed })),
  }
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn({ refreshToken })),
    refreshToken,
  }

  return { refreshToken, store: new RefreshTokenStore(prisma as unknown as PrismaService) }
}

describe('RefreshTokenStore.rotate', () => {
  it('renvoie null sans rien créer quand aucun token n’est réclamé', async () => {
    const { refreshToken, store } = setup(0)

    await expect(store.rotate(OLD, { expiresAt: LATER, tokenHash: 'h2' }, NOW)).resolves.toBeNull()
    expect(refreshToken.create).not.toHaveBeenCalled()
    expect(refreshToken.update).not.toHaveBeenCalled()
  })

  it('réclame le token seulement s’il est encore actif', async () => {
    const { refreshToken, store } = setup(1)

    await store.rotate(OLD, { expiresAt: LATER, tokenHash: 'h2' }, NOW)

    expect(refreshToken.updateMany).toHaveBeenNthCalledWith(1, {
      data: { usedAt: NOW },
      where: { expiresAt: { gt: NOW }, id: OLD.id, revokedAt: null, usedAt: null },
    })
  })

  it('crée le remplaçant dans la famille, le relie, et écarte les autres tokens actifs', async () => {
    const { refreshToken, store } = setup(1)

    await expect(store.rotate(OLD, { expiresAt: LATER, tokenHash: 'h2' }, NOW)).resolves.toEqual(
      CREATED,
    )

    expect(refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { expiresAt: LATER, familyId: OLD.familyId, tokenHash: 'h2', userId: OLD.userId },
      }),
    )
    expect(refreshToken.update).toHaveBeenCalledWith({
      data: { replacedById: CREATED.id },
      where: { id: OLD.id },
    })
    expect(refreshToken.updateMany).toHaveBeenNthCalledWith(2, {
      data: { revokedAt: NOW },
      where: {
        familyId: OLD.familyId,
        id: { not: CREATED.id },
        revokedAt: null,
        usedAt: null,
      },
    })
  })
})

describe('RefreshTokenStore.revokeFamily', () => {
  it('ne touche que les lignes non révoquées de la famille', async () => {
    const { refreshToken, store } = setup(3)

    await expect(store.revokeFamily(OLD.familyId, NOW)).resolves.toBe(3)
    expect(refreshToken.updateMany).toHaveBeenCalledWith({
      data: { revokedAt: NOW },
      where: { familyId: OLD.familyId, revokedAt: null },
    })
  })
})

describe('RefreshTokenStore : lectures', () => {
  it('ne renvoie jamais l’empreinte stockée', async () => {
    const findUnique = vi.fn(() => Promise.resolve(OLD))
    const store = new RefreshTokenStore({
      refreshToken: { findUnique },
    } as unknown as PrismaService)

    await store.findByHash('h1')

    const [query] = findUnique.mock.calls[0] as unknown as [{ select: Record<string, boolean> }]
    expect(query.select).not.toHaveProperty('tokenHash')
  })
})
