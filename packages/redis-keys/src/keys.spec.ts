import { describe, expect, it } from 'vitest'

import { bullPrefix, redisKeys, redisTtlSeconds, segment } from './index.js'

describe('redisKeys', () => {
  it('construit les clés par domaine', () => {
    expect(redisKeys.auth.revokedToken('3f2a-9c')).toBe('auth:revoked:3f2a-9c')
    expect(redisKeys.channels.live()).toBe('channels:live')
    expect(redisKeys.channels.liveLogins()).toBe('channels:live:logins')
    expect(redisKeys.cache.watchedChannels()).toBe('cache:channels:watched')
    expect(redisKeys.clip.creationLock('m_1')).toBe('clip:lock:m_1')
    expect(redisKeys.detection.cooldown('1234')).toBe('detection:cooldown:1234')
    expect(redisKeys.detection.baseline('1234')).toBe('detection:baseline:1234')
    expect(redisKeys.detection.sensitivity('1234')).toBe('detection:sensitivity:1234')
    expect(redisKeys.ingestion.lease('1234')).toBe('ingestion:lease:1234')
    expect(redisKeys.ingestion.instance('ing-1')).toBe('ingestion:instance:ing-1')
    expect(redisKeys.ingestion.instances()).toBe('ingestion:instances')
  })

  it('tronque la seconde du compteur à un entier', () => {
    expect(redisKeys.detection.bucket('1234', 1_700_000_000.9)).toBe(
      'detection:bucket:1234:1700000000',
    )
  })

  it('donne des clés distinctes pour des chaînes distinctes', () => {
    expect(redisKeys.ingestion.lease('1')).not.toBe(redisKeys.ingestion.lease('2'))
  })

  it('expose le préfixe BullMQ', () => {
    expect(bullPrefix()).toBe('bull')
  })
})

describe('segment', () => {
  it.each(['a', 'user_42', 'abc-123', '3f2a9c10-aaaa-bbbb-cccc-0123456789ab'])(
    'accepte %s',
    (value) => {
      expect(segment(value)).toBe(value)
    },
  )

  it.each([
    ['vide', ''],
    ['séparateur', 'a:b'],
    ['espace', 'a b'],
    ['glob', 'a*'],
    ['retour à la ligne', 'a\nb'],
    ['trop long', 'a'.repeat(129)],
  ])('refuse %s', (_label, value) => {
    expect(() => segment(value)).toThrow(TypeError)
  })

  it("empêche un identifiant d'en forger une autre clé", () => {
    expect(() => redisKeys.ingestion.lease('1234:other')).toThrow(TypeError)
    expect(() => redisKeys.detection.bucket('1234', Number.NaN)).toThrow(TypeError)
  })
})

describe('redisTtlSeconds', () => {
  it('respecte les délais du cahier des charges', () => {
    // US5 : reprise d'une chaîne en 15 s au plus ; US6 : 90 s entre deux moments ; US3 : 60 s.
    expect(redisTtlSeconds.ingestionLease).toBeLessThanOrEqual(15)
    expect(redisTtlSeconds.detectionCooldown).toBe(90)
    expect(redisTtlSeconds.watchedChannelsCache).toBeLessThanOrEqual(60)
  })
})
