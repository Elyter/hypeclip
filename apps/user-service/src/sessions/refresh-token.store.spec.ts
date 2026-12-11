import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type PrismaService } from '../prisma/prisma.service'
import { REFRESH_TOKEN_TTL_MS } from './refresh-token'
import { RefreshTokenStore, type StoredRefreshToken } from './refresh-token.store'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const LATER = new Date('2027-01-06T12:00:00.000Z')

const PRESENTED: StoredRefreshToken = {
  expiresAt: LATER,
  familyId: '019af0c2-0000-7000-8000-00000000fa01',
  id: '019af0c2-0000-7000-8000-000000000001',
  replacedById: null,
  revokedAt: null,
  usedAt: null,
  userId: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
}
const ISSUED: StoredRefreshToken = { ...PRESENTED, id: '019af0c2-0000-7000-8000-000000000002' }

/**
 * Faux Prisma : `$transaction(fn)` appelle `fn` avec le même client. `findUnique` rend les lignes
 * de `rows` par empreinte ou par id.
 */
function setup(rows: Record<string, StoredRefreshToken> = {}) {
  const calls: string[] = []
  const refreshToken = {
    create: vi.fn(() => Promise.resolve(ISSUED)),
    findUnique: vi.fn(({ where }: { where: { id?: string; tokenHash?: string } }) => {
      calls.push('findUnique')
      const row = where.tokenHash
        ? rows[where.tokenHash]
        : Object.values(rows).find(({ id }) => id === where.id)

      return Promise.resolve(row ?? null)
    }),
    update: vi.fn(() => Promise.resolve(PRESENTED)),
    updateMany: vi.fn(() => Promise.resolve({ count: 2 })),
  }
  const $executeRaw = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push(`lock ${strings.join('?')} ${JSON.stringify(values)}`)

    return Promise.resolve(1)
  })
  const prisma = {
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $executeRaw, refreshToken }),
    ),
    refreshToken,
  }

  return {
    $executeRaw,
    calls,
    refreshToken,
    store: new RefreshTokenStore(prisma as unknown as PrismaService),
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('RefreshTokenStore.renew', () => {
  it('token inconnu → invalid, sans verrou ni écriture', async () => {
    const { $executeRaw, refreshToken, store } = setup()

    await expect(store.renew('h1', 'h2')).resolves.toEqual({ decision: 'invalid' })
    expect($executeRaw).not.toHaveBeenCalled()
    expect(refreshToken.create).not.toHaveBeenCalled()
  })

  it('verrouille la famille, puis relit le token : la décision se prend sous le verrou', async () => {
    const { calls, store } = setup({ h1: PRESENTED })

    await store.renew('h1', 'h2')

    expect(calls[0]).toBe('findUnique')
    expect(calls[1]).toMatch(/pg_advisory_xact_lock/)
    expect(calls[1]).toContain(PRESENTED.familyId)
    expect(calls[2]).toBe('findUnique')
  })

  it('rotation : émet le remplaçant, marque le token utilisé et écarte les autres sans les révoquer', async () => {
    const { refreshToken, store } = setup({ h1: PRESENTED })

    await expect(store.renew('h1', 'h2')).resolves.toEqual({ decision: 'rotate', issued: ISSUED })

    expect(refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          expiresAt: new Date(NOW.getTime() + REFRESH_TOKEN_TTL_MS),
          familyId: PRESENTED.familyId,
          tokenHash: 'h2',
          userId: PRESENTED.userId,
        },
      }),
    )
    expect(refreshToken.update).toHaveBeenCalledWith({
      data: { replacedById: ISSUED.id, usedAt: NOW },
      where: { id: PRESENTED.id },
    })
    expect(refreshToken.updateMany).toHaveBeenCalledWith({
      data: { usedAt: NOW },
      where: {
        familyId: PRESENTED.familyId,
        id: { not: ISSUED.id },
        revokedAt: null,
        usedAt: null,
      },
    })
  })

  it('grâce : émet un token dans la famille sans toucher aux autres', async () => {
    const used = { ...PRESENTED, replacedById: ISSUED.id, usedAt: new Date(NOW.getTime() - 1000) }
    const { refreshToken, store } = setup({ h1: used, h9: ISSUED })

    await expect(store.renew('h1', 'h2')).resolves.toEqual({ decision: 'grace', issued: ISSUED })

    expect(refreshToken.create).toHaveBeenCalledOnce()
    expect(refreshToken.update).not.toHaveBeenCalled()
    expect(refreshToken.updateMany).not.toHaveBeenCalled()
  })

  it('réutilisation : révoque la famille sans rien émettre', async () => {
    const orphan = { ...PRESENTED, usedAt: new Date(NOW.getTime() - 1000) }
    const { refreshToken, store } = setup({ h1: orphan })

    await expect(store.renew('h1', 'h2')).resolves.toEqual({
      decision: 'reuse',
      presented: orphan,
    })

    expect(refreshToken.create).not.toHaveBeenCalled()
    expect(refreshToken.updateMany).toHaveBeenCalledWith({
      data: { revokedAt: NOW },
      where: { familyId: PRESENTED.familyId, revokedAt: null },
    })
  })
})

describe('RefreshTokenStore.revokeFamilyOf', () => {
  it('verrouille la famille, puis révoque ses lignes non révoquées, même si le token l’est', async () => {
    const revoked = { ...PRESENTED, revokedAt: NOW }
    const { calls, refreshToken, store } = setup({ h1: revoked })

    await expect(store.revokeFamilyOf('h1')).resolves.toBe(2)

    expect(calls[1]).toMatch(/pg_advisory_xact_lock/)
    expect(refreshToken.updateMany).toHaveBeenCalledWith({
      data: { revokedAt: NOW },
      where: { familyId: PRESENTED.familyId, revokedAt: null },
    })
  })

  it('token inconnu → 0, sans écriture', async () => {
    const { refreshToken, store } = setup()

    await expect(store.revokeFamilyOf('h1')).resolves.toBe(0)
    expect(refreshToken.updateMany).not.toHaveBeenCalled()
  })
})

describe('RefreshTokenStore : lectures', () => {
  it('ne renvoie jamais l’empreinte stockée', async () => {
    const { refreshToken, store } = setup({ h1: PRESENTED })

    await store.renew('h1', 'h2')

    for (const [query] of refreshToken.findUnique.mock.calls as unknown as [
      { select: Record<string, boolean> },
    ][]) {
      expect(query.select).not.toHaveProperty('tokenHash')
    }
  })
})
