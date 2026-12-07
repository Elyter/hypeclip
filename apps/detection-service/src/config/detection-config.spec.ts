import { describe, expect, it } from 'vitest'

import { loadDetectionConfig } from './detection-config'

const REDIS_URL = 'redis://:secret@localhost:6379'

describe('loadDetectionConfig', () => {
  it('applique les valeurs par défaut', () => {
    const config = loadDetectionConfig({ REDIS_URL })

    expect(config.natsUrl).toBe('nats://127.0.0.1:4222')
    expect(config.redisUrl).toBe(REDIS_URL)
    expect(config.settings).toMatchObject({ minRate: 5, multiplier: 3, windowSeconds: 5 })
  })

  it('lit les réglages de la détection', () => {
    const config = loadDetectionConfig({
      DETECTION_MIN_RATE: '8',
      DETECTION_MULTIPLIER: '4',
      DETECTION_WINDOW_SECONDS: '10',
      REDIS_URL,
    })

    expect(config.settings).toMatchObject({ minRate: 8, multiplier: 4, windowSeconds: 10 })
  })

  it('ignore une variable vide', () => {
    expect(loadDetectionConfig({ DETECTION_MULTIPLIER: '  ', REDIS_URL }).settings.multiplier).toBe(
      3,
    )
  })

  it.each([
    ['REDIS_URL absente', {}],
    ['coefficient inférieur ou égal à 1', { DETECTION_MULTIPLIER: '1', REDIS_URL }],
    ['fenêtre plus longue que les compteurs', { DETECTION_WINDOW_SECONDS: '61', REDIS_URL }],
    ['fenêtre non entière', { DETECTION_WINDOW_SECONDS: '2.5', REDIS_URL }],
    ['plancher négatif', { DETECTION_MIN_RATE: '-1', REDIS_URL }],
    ['plancher nul (publierait des moments à 0 msg/s)', { DETECTION_MIN_RATE: '0', REDIS_URL }],
  ])('refuse : %s', (_name, env) => {
    expect(() => loadDetectionConfig(env)).toThrow(/Configuration de la détection invalide/)
  })
})
