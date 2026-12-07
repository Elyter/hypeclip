import type { ChatMessageReceived } from '@hypeclip/contracts'

import { decodeEvent, eventSubjects } from '@hypeclip/contracts'
import { redisKeys } from '@hypeclip/redis-keys'
import { connect, type NatsConnection } from '@nats-io/transport-node'
import { Logger } from '@nestjs/common'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { loadIngestionConfig } from '../config/ingestion-config'
import { ListeningService } from '../listening/listening.service'
import { RedisLeaseStore } from '../listening/redis-lease-store'
import { NatsService } from '../nats/nats.service'
import { RedisService } from '../redis/redis.service'
import { ChatSourceService } from './chat-source.service'
import { loadReplay } from './replay/replay-file'
import { ReplayListener, ReplayLiveChannelSource } from './replay/replay-listener'

// Test d'intégration : il demande NATS et Redis (`docker compose up -d --wait nats redis`) et
// REDIS_URL avec le mot de passe du .env (ex. redis://:redis-dev@127.0.0.1:6379).
const NATS_URL = process.env.NATS_URL ?? 'nats://127.0.0.1:4222'
const REDIS_URL = process.env.REDIS_URL ?? 'redis://:redis-dev@127.0.0.1:6379'
const RUN = Date.now()

function createInstance(name: string) {
  const config = loadIngestionConfig({
    CHAT_SOURCE: 'replay',
    INGESTION_INSTANCE_ID: `test-${RUN}-${name}`,
    NATS_URL,
    REDIS_URL,
    REPLAY_SCENARIO: 'calm',
    // 10 minutes de chat en 0,6 s.
    REPLAY_SPEED: '1000',
  })
  const redis = new RedisService(config)
  const nats = new NatsService(config)

  return { config, nats, redis }
}

describe("replay du chat jusqu'à NATS, avec plusieurs répliques", () => {
  let subscriber: NatsConnection | undefined
  const instances = ['a', 'b', 'c'].map((name) => createInstance(name))

  beforeAll(async () => {
    Logger.overrideLogger(false)
    subscriber = await connect({ servers: NATS_URL })
  })

  afterAll(async () => {
    await subscriber?.drain()
  })

  it('trois instances, un seul replay : chaque message arrive une fois, conforme au contrat', async () => {
    const scenario = await loadReplay('calm')
    const received: ChatMessageReceived[] = []

    subscriber?.subscribe(eventSubjects.chatMessageReceived, {
      callback: (_error, message) => {
        received.push(decodeEvent('chat.message.received', message.data))
      },
    })
    await subscriber?.flush()

    // Une chaîne propre à ce test : un autre replay en cours ne mélange pas ses baux avec les nôtres.
    const { redis } = instances[0]!
    await redis.connect()
    await redis.client.del(redisKeys.ingestion.lease(scenario.channelId))

    const sources = instances.map(({ config, nats, redis: instanceRedis }) => {
      const listening = new ListeningService(
        config,
        new RedisLeaseStore(instanceRedis),
        new ReplayLiveChannelSource(scenario),
        new ReplayListener({
          publish: (message) => {
            nats.publish('chat.message.received', message)
          },
          scenario,
          scenarioName: 'calm',
          speed: config.replaySpeed,
        }),
      )

      return new ChatSourceService(config, listening, nats, instanceRedis)
    })

    for (const source of sources) {
      await source.onApplicationBootstrap()
    }

    await new Promise((resolve) => setTimeout(resolve, 1200))

    for (const source of sources) {
      await source.beforeApplicationShutdown()
    }

    for (const { nats, redis: instanceRedis } of instances) {
      await nats.flush()
      await nats.onApplicationShutdown()
      await instanceRedis.onApplicationShutdown()
    }

    await subscriber?.flush()

    expect(received).toHaveLength(scenario.messages.length)
    expect(new Set(received.map((message) => message.messageId)).size).toBe(received.length)
    expect(new Set(received.map((message) => message.channelId))).toEqual(
      new Set([scenario.channelId]),
    )
  })
})
