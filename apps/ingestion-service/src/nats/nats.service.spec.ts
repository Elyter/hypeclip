import { describe, expect, it } from 'vitest'

import { NatsService } from './nats.service'

const config = {
  chatSource: 'replay',
  instanceId: 'ing-test',
  natsUrl: 'nats://127.0.0.1:4222',
  redisUrl: 'redis://127.0.0.1:6379',
  replayScenario: 'calm',
  replaySpeed: 1,
} as const

const message = {
  authorId: 'u1',
  channelId: '900000001',
  channelLogin: 'replay_calm',
  messageId: 'm-1',
  sentAt: '2026-12-07T09:30:00.000Z',
  text: 'salut',
}

describe('NatsService', () => {
  it('refuse de publier avant la connexion', () => {
    expect(() => new NatsService(config).publish('chat.message.received', message)).toThrow(
      /connect\(\)/,
    )
  })

  it("s'arrête sans erreur quand il n'a jamais été connecté", async () => {
    const nats = new NatsService(config)

    await expect(nats.flush()).resolves.toBeUndefined()
    await expect(nats.onApplicationShutdown()).resolves.toBeUndefined()
  })
})
