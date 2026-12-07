import type { ChatMessageReceived } from '@hypeclip/contracts'

import { chatMessageReceivedSchema } from '@hypeclip/contracts'
import { describe, expect, it, vi } from 'vitest'

import type { IngestionConfig } from '../config/ingestion-config'
import type { NatsService } from '../nats/nats.service'

import { ChatSourceService } from './chat-source.service'

function setup(overrides: Partial<IngestionConfig> = {}) {
  const published: { payload: ChatMessageReceived; subject: string }[] = []
  const connect = vi.fn(() => Promise.resolve())
  const nats = {
    connect,
    publish: (subject: string, payload: ChatMessageReceived) => {
      published.push({ payload, subject })
    },
  } as unknown as NatsService
  const config: IngestionConfig = {
    chatSource: 'replay',
    natsUrl: 'nats://127.0.0.1:4222',
    replayScenario: 'calm',
    // 10 minutes de chat en 0,6 s.
    replaySpeed: 1000,
    ...overrides,
  }

  return { connect, published, service: new ChatSourceService(config, nats) }
}

describe('ChatSourceService', () => {
  it('ne fait rien sans CHAT_SOURCE : pas de connexion NATS, pas de message', async () => {
    const { connect, published, service } = setup({ chatSource: undefined })

    await service.onApplicationBootstrap()
    await service.waitForReplay()

    expect(connect).not.toHaveBeenCalled()
    expect(published).toEqual([])
  })

  it('rejoue le scénario sur chat.message.received', async () => {
    const { connect, published, service } = setup()

    await service.onApplicationBootstrap()
    await service.waitForReplay()

    expect(connect).toHaveBeenCalledOnce()
    expect(published).toHaveLength(284)
    expect(new Set(published.map(({ subject }) => subject))).toEqual(
      new Set(['chat.message.received']),
    )

    for (const { payload } of published) {
      expect(() => chatMessageReceivedSchema.parse(payload)).not.toThrow()
      expect(payload.channelId).toBe('900000001')
    }
  })

  it('ne bloque pas le démarrage pendant que le chat est rejoué', async () => {
    const { published, service } = setup({ replaySpeed: 1 })

    await service.onApplicationBootstrap()

    // Au bout du démarrage, le replay (10 min à vitesse réelle) vient à peine de commencer.
    expect(published.length).toBeLessThan(5)

    await service.beforeApplicationShutdown()
    await service.waitForReplay()
  })

  it("arrête le replay à l'arrêt du service", async () => {
    const { published, service } = setup({ replaySpeed: 50 })

    await service.onApplicationBootstrap()
    await service.beforeApplicationShutdown()
    await service.waitForReplay()

    expect(published.length).toBeLessThan(284)
  })

  it('échoue au démarrage si le scénario est inconnu', async () => {
    const { connect, service } = setup({ replayScenario: 'inexistant' })

    await expect(service.onApplicationBootstrap()).rejects.toThrow(/Scénario inconnu/)
    expect(connect).not.toHaveBeenCalled()
  })

  it('échoue au démarrage si NATS est injoignable', async () => {
    const { connect, service } = setup()

    connect.mockRejectedValueOnce(new Error('connection refused'))

    await expect(service.onApplicationBootstrap()).rejects.toThrow('connection refused')
  })

  it("garde l'erreur quand la publication échoue en cours de replay", async () => {
    const nats = {
      connect: () => Promise.resolve(),
      publish: () => {
        throw new Error('CONNECTION_CLOSED')
      },
    } as unknown as NatsService
    const service = new ChatSourceService(
      {
        chatSource: 'replay',
        natsUrl: 'nats://127.0.0.1:4222',
        replayScenario: 'calm',
        replaySpeed: 1000,
      },
      nats,
    )

    expect(service.failure()).toBeUndefined()

    await service.onApplicationBootstrap()
    await service.waitForReplay()

    expect(service.failure()).toEqual(new Error('CONNECTION_CLOSED'))
  })
})
