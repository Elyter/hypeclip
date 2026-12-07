import { refreshTokenSchema } from '@hypeclip/contracts'
import { describe, expect, it } from 'vitest'

import {
  decideRefresh,
  generateRefreshToken,
  hashRefreshToken,
  REFRESH_GRACE_MS,
  type RefreshDecision,
  type TokenState,
} from './refresh-token'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const LATER = new Date('2027-01-06T12:00:00.000Z')

const active: TokenState = { expiresAt: LATER, revokedAt: null, usedAt: null }
const usedAgo = (ms: number): TokenState => ({ ...active, usedAt: ago(ms) })

describe('generateRefreshToken', () => {
  it('produit 43 caractères base64url, différents à chaque appel', () => {
    const tokens = Array.from({ length: 50 }, () => generateRefreshToken())

    for (const token of tokens) {
      expect(token).toMatch(/^[\w-]{43}$/)
      expect(refreshTokenSchema.safeParse(token).success).toBe(true)
    }
    expect(new Set(tokens).size).toBe(tokens.length)
  })
})

describe('hashRefreshToken', () => {
  it('est stable et ne contient pas le token', () => {
    const token = generateRefreshToken()
    const hash = hashRefreshToken(token)

    expect(hashRefreshToken(token)).toBe(hash)
    expect(hash).toMatch(/^[\da-f]{64}$/)
    expect(hash).not.toContain(token)
    expect(hashRefreshToken(generateRefreshToken())).not.toBe(hash)
  })
})

describe('decideRefresh', () => {
  it.each<[string, null | TokenState, null | TokenState, RefreshDecision]>([
    ['inconnu', null, null, 'invalid'],
    ['révoqué', { ...active, revokedAt: ago(1000) }, null, 'invalid'],
    ['expiré', { ...active, expiresAt: ago(1) }, null, 'invalid'],
    ['expirant à cet instant', { ...active, expiresAt: NOW }, null, 'invalid'],
    ['actif', active, null, 'rotate'],
    ['utilisé il y a 10 s, remplaçant actif', usedAgo(10_000), active, 'grace'],
    ['utilisé il y a 31 s, remplaçant actif', usedAgo(31_000), active, 'reuse'],
    ['utilisé il y a exactement 30 s', usedAgo(REFRESH_GRACE_MS), active, 'reuse'],
    ['utilisé il y a 10 s, remplaçant déjà utilisé', usedAgo(10_000), usedAgo(5000), 'reuse'],
    [
      'utilisé il y a 10 s, remplaçant révoqué',
      usedAgo(10_000),
      { ...active, revokedAt: ago(1000) },
      'reuse',
    ],
    ['utilisé il y a 10 s, sans remplaçant', usedAgo(10_000), null, 'reuse'],
    [
      'utilisé, puis révoqué avec sa famille',
      { ...usedAgo(10_000), revokedAt: ago(1) },
      active,
      'invalid',
    ],
  ])('%s → %s', (_label, token, successor, expected) => {
    expect(decideRefresh(token, successor, NOW)).toBe(expected)
  })
})
