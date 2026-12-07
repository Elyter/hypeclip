import type { MomentDetected } from '@hypeclip/contracts'

import { decodeEvent, encodeEvent, eventSubjects } from '@hypeclip/contracts'
import { redisKeys } from '@hypeclip/redis-keys'
import { connect, type NatsConnection } from '@nats-io/transport-node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { loadDetectionConfig } from '../config/detection-config'
import { NatsService } from '../nats/nats.service'
import { RedisService } from '../redis/redis.service'
import { loadReplayMessages } from '../testing/replays'
import { ChatConsumerService } from './chat-consumer.service'
import { DetectionService } from './detection.service'
import { RedisDetectionStore } from './redis-detection-store'

// Test d'intégration : il demande NATS et Redis (`docker compose up -d --wait nats redis`) et
// REDIS_URL avec le mot de passe du .env (ex. redis://:redis-dev@127.0.0.1:6379).
const NATS_URL = process.env.NATS_URL ?? 'nats://127.0.0.1:4222'
const REDIS_URL = process.env.REDIS_URL ?? 'redis://:redis-dev@127.0.0.1:6379'
// Chaîne propre à cette exécution : relancer le test ne retombe pas sur le cooldown d'avant.
const CHANNEL_ID = `8${Date.now()}`

describe('détection de bout en bout (NATS + Redis)', () => {
  let publisher: NatsConnection | undefined
  let redisService: RedisService | undefined
  let consumer: ChatConsumerService | undefined
  const moments: MomentDetected[] = []

  beforeAll(async () => {
    const config = loadDetectionConfig({ NATS_URL, REDIS_URL })

    redisService = new RedisService(config)
    publisher = await connect({ servers: NATS_URL })

    const nats = new NatsService(config)

    consumer = new ChatConsumerService(
      new DetectionService(config, new RedisDetectionStore(redisService.client)),
      nats,
      redisService,
    )
    publisher.subscribe(eventSubjects.momentDetected, {
      callback: (_error, message) => {
        moments.push(decodeEvent('moment.detected', message.data))
      },
    })
    await consumer.onApplicationBootstrap()
  })

  afterAll(async () => {
    await consumer?.beforeApplicationShutdown()
    await publisher?.drain()

    const redis = redisService?.client

    if (redis) {
      const keys = await redis.keys(`detection:*:${CHANNEL_ID}*`)

      if (keys.length > 0) {
        await redis.del(keys)
      }
    }

    await redisService?.onApplicationShutdown()
  })

  it('le replay « spike » publie exactement un moment.detected', async () => {
    const messages = loadReplayMessages('spike', { channelId: CHANNEL_ID })

    for (const message of messages) {
      publisher?.publish(
        eventSubjects.chatMessageReceived,
        encodeEvent('chat.message.received', message),
      )
    }

    await publisher?.flush()
    // Le consommateur traite en séquence : on attend que le dernier message soit compté.
    const lastSecond = Math.floor(Date.parse(messages.at(-1)?.sentAt ?? '') / 1000)

    await expect
      .poll(
        async () => redisService?.client.get(redisKeys.detection.bucket(CHANNEL_ID, lastSecond)),
        {
          interval: 100,
          timeout: 20_000,
        },
      )
      .not.toBeNull()

    expect(moments).toHaveLength(1)
    expect(moments[0]).toMatchObject({ channelId: CHANNEL_ID, channelLogin: 'replay_spike' })
  })

  it('pose un cooldown de 90 s au plus sur la chaîne', async () => {
    const ttl = (await redisService?.client.ttl(redisKeys.detection.cooldown(CHANNEL_ID))) ?? -2

    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(90)
  })

  it('ne perd aucune mise à jour de la base quand deux instances écrivent en même temps', async () => {
    const client = redisService?.client

    if (!client) {
      throw new Error('Redis non connecté')
    }

    const channelId = `${CHANNEL_ID}1`
    const store = new RedisDetectionStore(client)
    const other = new RedisDetectionStore(client)
    const increment = (target: RedisDetectionStore) =>
      target.updateBaseline(channelId, (current) => ({
        state: {
          rate: 1,
          samples: (current?.samples ?? 0) + 1,
          since: current?.since ?? 1,
        },
      }))

    await Promise.all(
      Array.from({ length: 10 }, (_, index) => increment(index % 2 === 0 ? store : other)),
    )

    const final = await store.updateBaseline(channelId, (current) => ({
      state: current ?? { rate: 0, samples: 0, since: 0 },
    }))

    expect(final.state.samples).toBe(10)
    await client.del(redisKeys.detection.baseline(channelId))
  })
})
