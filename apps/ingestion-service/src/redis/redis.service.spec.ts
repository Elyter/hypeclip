import { describe, expect, it } from 'vitest'

import { loadIngestionConfig } from '../config/ingestion-config'
import { RedisService } from './redis.service'

// Port fermé : rien n'écoute sur 127.0.0.1:1, la connexion est refusée tout de suite.
const config = loadIngestionConfig({
  CHAT_SOURCE: 'replay',
  REDIS_URL: 'redis://:secret@127.0.0.1:1',
})

describe('RedisService', () => {
  it('signale Redis indisponible avant la connexion', () => {
    const redis = new RedisService(config)

    expect(redis.failure()?.message).toMatch(/Redis indisponible \(wait\)/)
    redis.client.disconnect()
  })

  it('refuse de démarrer avec la cause de l échec quand Redis est injoignable', async () => {
    const redis = new RedisService(config)

    await expect(redis.connect()).rejects.toThrow(/Redis inaccessible : .*ECONNREFUSED/)
    await redis.onApplicationShutdown()
  })
})
