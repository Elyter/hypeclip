import { describe, expect, it, vi } from 'vitest'

import type { IngestionConfig } from '../config/ingestion-config'
import type { ListeningService } from '../listening/listening.service'
import type { NatsService } from '../nats/nats.service'
import type { RedisService } from '../redis/redis.service'

import { ChatSourceService } from './chat-source.service'

function setup(overrides: Partial<IngestionConfig> = {}) {
  const calls: string[] = []
  const redis = {
    connect: vi.fn(() => {
      calls.push('redis')

      return Promise.resolve()
    }),
    failure: vi.fn((): Error | undefined => undefined),
  }
  const nats = {
    connect: vi.fn(() => {
      calls.push('nats')

      return Promise.resolve()
    }),
  }
  const listening = {
    failure: vi.fn((): Error | undefined => undefined),
    start: vi.fn(() => {
      calls.push('start')

      return Promise.resolve()
    }),
    stop: vi.fn(() => {
      calls.push('stop')

      return Promise.resolve()
    }),
  }
  const config: IngestionConfig = {
    chatSource: 'replay',
    instanceId: 'ing-test',
    natsUrl: 'nats://127.0.0.1:4222',
    redisUrl: 'redis://127.0.0.1:6379',
    replayScenario: 'calm',
    replaySpeed: 1,
    ...overrides,
  }

  return {
    calls,
    listening,
    nats,
    redis,
    service: new ChatSourceService(
      config,
      listening as unknown as ListeningService,
      nats as unknown as NatsService,
      redis as unknown as RedisService,
    ),
  }
}

describe('ChatSourceService', () => {
  it('ne fait rien sans CHAT_SOURCE : ni Redis, ni NATS, ni écoute', async () => {
    const { calls, service } = setup({ chatSource: undefined, redisUrl: undefined })

    await service.onApplicationBootstrap()
    await service.beforeApplicationShutdown()

    expect(calls).toEqual([])
    expect(service.failure()).toBeUndefined()
  })

  it("se connecte à Redis puis NATS avant de commencer l'écoute", async () => {
    const { calls, service } = setup()

    await service.onApplicationBootstrap()

    expect(calls).toEqual(['redis', 'nats', 'start'])
  })

  it('échoue au démarrage si Redis est injoignable, sans toucher à NATS', async () => {
    const { nats, redis, service } = setup()

    redis.connect.mockRejectedValueOnce(new Error('Redis inaccessible : WRONGPASS'))

    await expect(service.onApplicationBootstrap()).rejects.toThrow('Redis inaccessible')
    expect(nats.connect).not.toHaveBeenCalled()
  })

  it('échoue au démarrage si NATS est injoignable', async () => {
    const { listening, nats, service } = setup()

    nats.connect.mockRejectedValueOnce(new Error('connection refused'))

    await expect(service.onApplicationBootstrap()).rejects.toThrow('connection refused')
    expect(listening.start).not.toHaveBeenCalled()
  })

  it("arrête l'écoute à l'arrêt du service", async () => {
    const { calls, service } = setup()

    await service.onApplicationBootstrap()
    await service.beforeApplicationShutdown()

    expect(calls.at(-1)).toBe('stop')
  })

  it("remonte l'échec de Redis, puis celui de l'écoute", () => {
    const { listening, redis, service } = setup()

    expect(service.failure()).toBeUndefined()

    listening.failure.mockReturnValue(new Error('baux perdus'))
    expect(service.failure()?.message).toBe('baux perdus')

    redis.failure.mockReturnValue(new Error('Redis indisponible'))
    expect(service.failure()?.message).toBe('Redis indisponible')
  })
})
