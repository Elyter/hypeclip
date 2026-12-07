import type { ChatMessageReceived } from '@hypeclip/contracts'

import { decodeEvent, eventSubjects } from '@hypeclip/contracts'
import { connect, type NatsConnection } from '@nats-io/transport-node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { NatsService } from '../nats/nats.service'
import { ChatSourceService } from './chat-source.service'

// Test d'intégration : il demande un NATS lancé (`docker compose up -d --wait nats`).
const NATS_URL = process.env.NATS_URL ?? 'nats://127.0.0.1:4222'

describe("replay du chat jusqu'à NATS", () => {
  let subscriber: NatsConnection | undefined
  const nats = new NatsService({
    chatSource: 'replay',
    natsUrl: NATS_URL,
    replayScenario: 'calm',
    replaySpeed: 1000,
  })

  beforeAll(async () => {
    subscriber = await connect({ servers: NATS_URL })
  })

  afterAll(async () => {
    // Si NATS n'est pas lancé, `connect` a échoué dans beforeAll : on ne masque pas cette erreur.
    await nats.onApplicationShutdown()
    await subscriber?.drain()
  })

  it('un abonné reçoit tous les messages du scénario, conformes au contrat', async () => {
    const received: ChatMessageReceived[] = []

    subscriber?.subscribe(eventSubjects.chatMessageReceived, {
      callback: (_error, message) => {
        received.push(decodeEvent('chat.message.received', message.data))
      },
    })
    await subscriber?.flush()

    const service = new ChatSourceService(
      {
        chatSource: 'replay',
        natsUrl: NATS_URL,
        replayScenario: 'calm',
        replaySpeed: 1000,
      },
      nats,
    )

    await service.onApplicationBootstrap()
    await service.waitForReplay()
    await nats.flush()
    await subscriber?.flush()

    expect(received).toHaveLength(284)
    expect(new Set(received.map((message) => message.messageId)).size).toBe(284)
    expect(new Set(received.map((message) => message.channelId))).toEqual(new Set(['900000001']))
  })
})
