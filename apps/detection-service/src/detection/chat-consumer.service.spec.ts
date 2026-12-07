import { encodeEvent } from '@hypeclip/contracts'
import { describe, expect, it, vi } from 'vitest'

import type { NatsService } from '../nats/nats.service'
import type { RedisService } from '../redis/redis.service'
import type { DetectionService } from './detection.service'

import { ChatConsumerService } from './chat-consumer.service'

const encoder = new TextEncoder()
const message = {
  authorId: 'u1',
  channelId: '123',
  channelLogin: 'some_streamer',
  messageId: 'm-1',
  sentAt: '2026-12-07T09:00:00.000Z',
  text: 'GG',
}
const moment = {
  baselineRate: 2,
  channelId: '123',
  channelLogin: 'some_streamer',
  detectedAt: message.sentAt,
  momentId: '3f2a9c10-1111-4222-8333-0123456789ab',
  peakRate: 40,
}

const redis = { connect: () => Promise.resolve() } as unknown as RedisService

/**
 * Un NatsService factice qui livre `payloads` puis termine l'itération. Comme le vrai, il refuse
 * de publier une fois la connexion vidée (`draining`), et `drain()` sur l'abonnement termine
 * l'itération après les messages déjà reçus.
 */
function setup(payloads: Uint8Array[], handle: DetectionService['handle']) {
  const published: [string, unknown][] = []
  const events: string[] = []
  const state = { draining: false }
  const nats = {
    connect: vi.fn(() => Promise.resolve()),
    onApplicationShutdown: vi.fn(() => {
      events.push('connexion vidée')
      state.draining = true

      return Promise.resolve()
    }),
    publish: (subject: string, payload: unknown) => {
      if (state.draining) {
        throw new Error('connexion en cours de drain')
      }

      published.push([subject, payload])
    },
    subscribe: () => ({
      drain: () => {
        events.push('abonnement vidé')

        return Promise.resolve()
      },
      [Symbol.asyncIterator]: () => {
        let index = 0

        return {
          next: () =>
            Promise.resolve(
              index < payloads.length
                ? { done: false as const, value: { data: payloads[index++] } }
                : { done: true as const, value: undefined },
            ),
        }
      },
    }),
  } as unknown as NatsService
  const consumer = new ChatConsumerService({ handle } as DetectionService, nats, redis)

  return { consumer, events, published }
}

describe('ChatConsumerService', () => {
  it('publie le moment renvoyé par la détection', async () => {
    const { consumer, published } = setup([encodeEvent('chat.message.received', message)], () =>
      Promise.resolve(moment),
    )

    await consumer.onApplicationBootstrap()
    await consumer.waitForEnd()

    expect(published).toEqual([['moment.detected', moment]])
  })

  it("ne publie rien quand il n'y a pas de pic", async () => {
    const { consumer, published } = setup([encodeEvent('chat.message.received', message)], () =>
      Promise.resolve(undefined),
    )

    await consumer.onApplicationBootstrap()
    await consumer.waitForEnd()

    expect(published).toEqual([])
  })

  it('ignore un message invalide et traite le suivant', async () => {
    const handle = vi.fn(() => Promise.resolve(undefined))
    const { consumer } = setup(
      [
        encoder.encode('pas du json'),
        encoder.encode('{"text":"x"}'),
        encodeEvent('chat.message.received', message),
      ],
      handle,
    )

    await consumer.onApplicationBootstrap()
    await consumer.waitForEnd()

    expect(handle).toHaveBeenCalledTimes(1)
    expect(consumer.failure()).toBeUndefined()
  })

  it('continue après une panne de la détection (Redis)', async () => {
    const handle = vi
      .fn<DetectionService['handle']>()
      .mockRejectedValueOnce(new Error('Redis indisponible'))
      .mockResolvedValueOnce(moment)
    const { consumer, published } = setup(
      [
        encodeEvent('chat.message.received', message),
        encodeEvent('chat.message.received', message),
      ],
      handle,
    )

    await consumer.onApplicationBootstrap()
    await consumer.waitForEnd()

    expect(published).toHaveLength(1)
    expect(consumer.failure()).toBeUndefined()
  })

  it("remonte l'erreur quand l'abonnement s'arrête de façon anormale", async () => {
    const nats = {
      connect: () => Promise.resolve(),
      subscribe: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new Error('abonnement perdu')),
        }),
      }),
    } as unknown as NatsService
    const consumer = new ChatConsumerService(
      { handle: vi.fn() } as unknown as DetectionService,
      nats,
      redis,
    )

    await consumer.onApplicationBootstrap()
    await consumer.waitForEnd()

    expect(consumer.failure()?.message).toBe('abonnement perdu')
  })

  it("vide l'abonnement avant la connexion, et publie les messages déjà reçus", async () => {
    const { consumer, events, published } = setup(
      [encodeEvent('chat.message.received', message)],
      () => Promise.resolve(moment),
    )

    await consumer.onApplicationBootstrap()
    await consumer.beforeApplicationShutdown()

    expect(events).toEqual(['abonnement vidé', 'connexion vidée'])
    expect(published).toEqual([['moment.detected', moment]])
    expect(consumer.failure()).toBeUndefined()
  })

  it('échoue au démarrage quand Redis est injoignable, sans écouter NATS', async () => {
    const subscribe = vi.fn()
    const nats = { connect: vi.fn(), subscribe } as unknown as NatsService
    const failingRedis = {
      connect: () => Promise.reject(new Error('NOAUTH')),
    } as unknown as RedisService
    const consumer = new ChatConsumerService({} as DetectionService, nats, failingRedis)

    await expect(consumer.onApplicationBootstrap()).rejects.toThrow('NOAUTH')
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('échoue au démarrage quand NATS est injoignable', async () => {
    const nats = {
      connect: () => Promise.reject(new Error('NATS absent')),
    } as unknown as NatsService
    const consumer = new ChatConsumerService({} as DetectionService, nats, redis)

    await expect(consumer.onApplicationBootstrap()).rejects.toThrow('NATS absent')
  })
})
