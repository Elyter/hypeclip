import { redisKeys } from '@hypeclip/redis-keys'
import { Logger } from '@nestjs/common'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { LiveChannel } from './lease-store'

import { loadIngestionConfig } from '../config/ingestion-config'
import { RedisService } from '../redis/redis.service'
import { FakeListener } from '../testing/in-memory-lease-store'
import { ListeningService } from './listening.service'
import { RedisLeaseStore } from './redis-lease-store'
import { RedisLiveChannelSource } from './redis-live-channels'

// Test d'intégration : il demande Redis (`docker compose up -d --wait redis`) et REDIS_URL avec
// le mot de passe du .env (ex. redis://:redis-dev@127.0.0.1:6379). Il dure environ 25 s : les baux
// durent vraiment 10 s.
const REDIS_URL = process.env.REDIS_URL ?? 'redis://:redis-dev@127.0.0.1:6379'
const RUN = Date.now()
const CHANNELS: LiveChannel[] = Array.from({ length: 9 }, (_, index) => ({
  id: `7${RUN}${index}`,
  login: `integration_${index}`,
}))
const INTERVAL_MS = 500

/** Nombre d'écoutes de chacune de nos chaînes de test. */
function ours(counts: Map<string, number>): number[] {
  return CHANNELS.map((channel) => counts.get(channel.id) ?? 0)
}

async function waitFor(condition: () => boolean, timeoutMs: number): Promise<number> {
  const startedAt = Date.now()

  while (!condition()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Condition non atteinte en ${timeoutMs} ms`)
    }

    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  return Date.now() - startedAt
}

describe('coordination des écoutes (Redis)', () => {
  const redisService = new RedisService(loadIngestionConfig({ CHAT_SOURCE: 'twitch', REDIS_URL }))
  const nodes = new Map<
    string,
    { listener: FakeListener; redis: RedisService; service: ListeningService }
  >()

  function join(name: string) {
    const config = loadIngestionConfig({
      CHAT_SOURCE: 'twitch',
      INGESTION_INSTANCE_ID: `test-${RUN}-${name}`,
      REDIS_URL,
    })
    const redis = new RedisService(config)
    const listener = new FakeListener()
    const service = new ListeningService(
      config,
      new RedisLeaseStore(redis),
      new RedisLiveChannelSource(redis),
      listener,
      { intervalMs: INTERVAL_MS },
    )

    nodes.set(name, { listener, redis, service })

    return { redis, service }
  }

  function coverage(): Map<string, number> {
    const counts = new Map<string, number>()

    for (const { listener } of nodes.values()) {
      for (const channelId of listener.listening) {
        counts.set(channelId, (counts.get(channelId) ?? 0) + 1)
      }
    }

    return counts
  }

  beforeAll(async () => {
    Logger.overrideLogger(false)
    await redisService.connect()
    await redisService.client.sadd(
      redisKeys.channels.live(),
      ...CHANNELS.map((channel) => channel.id),
    )
    await redisService.client.hset(
      redisKeys.channels.liveLogins(),
      Object.fromEntries(CHANNELS.map((channel) => [channel.id, channel.login])),
    )
  })

  afterAll(async () => {
    await redisService.client.srem(
      redisKeys.channels.live(),
      ...CHANNELS.map((channel) => channel.id),
    )
    await redisService.client.hdel(
      redisKeys.channels.liveLogins(),
      ...CHANNELS.map((channel) => channel.id),
    )
    await redisService.client.del(
      ...CHANNELS.map((channel) => redisKeys.ingestion.lease(channel.id)),
    )

    for (const { redis, service } of nodes.values()) {
      await service.stop()
      await redis.onApplicationShutdown()
    }

    await redisService.onApplicationShutdown()
  })

  it('lit les chaînes en live avec leur login', async () => {
    const { redis } = join('source')
    await redis.connect()

    const channels = await new RedisLiveChannelSource(redis).list()

    expect(channels).toEqual(expect.arrayContaining(CHANNELS))
    nodes.delete('source')
    await redis.onApplicationShutdown()
  })

  it('ne garde que les instances vivantes, et retire les autres de la liste', async () => {
    const { redis } = join('alive')

    await redis.connect()

    const store = new RedisLeaseStore(redis)
    const ghost = `ghost-${RUN}`

    await store.heartbeat(`alive-${RUN}`)
    await redis.client.sadd(redisKeys.ingestion.instances(), ghost)

    const alive = await store.aliveInstances()

    expect(alive).toContain(`alive-${RUN}`)
    expect(alive).not.toContain(ghost)
    expect(await redis.client.sismember(redisKeys.ingestion.instances(), ghost)).toBe(0)

    await store.leave(`alive-${RUN}`)
    nodes.delete('alive')
    await redis.onApplicationShutdown()
  })

  it('répartit les chaînes entre trois instances, chacune écoutée une seule fois', async () => {
    for (const name of ['a', 'b', 'c']) {
      const { redis, service } = join(name)

      await redis.connect()
      await service.start()
    }

    // Seules nos chaînes de test comptent : d'autres tests ou un vrai service peuvent partager Redis.
    await waitFor(() => {
      const loads = [...nodes.values()].map(
        ({ listener }) => CHANNELS.filter((channel) => listener.listening.has(channel.id)).length,
      )

      return (
        ours(coverage()).every((count) => count === 1) &&
        Math.max(...loads) - Math.min(...loads) <= 1
      )
    }, 15_000)

    expect(ours(coverage())).toEqual(Array.from({ length: 9 }, () => 1))
  })

  it("reprend les chaînes d'une instance arrêtée brutalement en moins de 15 s", async () => {
    const crashed = nodes.get('c')!
    const orphaned = CHANNELS.filter((channel) => crashed.listener.listening.has(channel.id))

    expect(orphaned.length).toBeGreaterThan(0)

    // Arrêt brutal : le processus disparaît sans rendre ses baux ni se retirer de la liste.
    crashed.redis.client.disconnect()
    crashed.listener.listening.clear()

    const elapsed = await waitFor(
      () => CHANNELS.every((channel) => (coverage().get(channel.id) ?? 0) === 1),
      20_000,
    )

    expect(elapsed).toBeLessThanOrEqual(15_000)
    expect(
      [...nodes.entries()]
        .filter(([name]) => name !== 'c')
        .map(([, node]) => node.listener.listening.size)
        .toSorted((a, b) => a - b),
    ).toEqual([4, 5])
  }, 30_000)
})
