import type { ChatMessageReceived } from '@hypeclip/contracts'

import { Logger } from '@nestjs/common'
import { beforeAll, describe, expect, it } from 'vitest'

import type { IngestionConfig } from '../../config/ingestion-config'

import { ListeningService } from '../../listening/listening.service'
import { FakeRedis, InMemoryLeaseStore } from '../../testing/in-memory-lease-store'
import { loadReplay } from './replay-file'
import { ReplayListener, ReplayLiveChannelSource } from './replay-listener'

async function setup(speed = 1000) {
  const scenario = await loadReplay('calm')
  const published: ChatMessageReceived[] = []
  const listener = new ReplayListener({
    publish: (message) => {
      published.push(message)
    },
    scenario,
    scenarioName: 'calm',
    speed,
  })

  return { listener, published, scenario }
}

describe('ReplayListener', () => {
  beforeAll(() => {
    Logger.overrideLogger(false)
  })

  it('rejoue le scénario de sa chaîne', async () => {
    const { listener, published, scenario } = await setup()

    listener.start({ id: scenario.channelId, login: scenario.channelLogin })
    // La fin du replay : stop attend la fin du travail en cours, ici interrompu.
    await new Promise((resolve) => setTimeout(resolve, 900))
    await listener.stop(scenario.channelId)

    expect(published).toHaveLength(scenario.messages.length)
  })

  it('ne rejoue rien pour une autre chaîne', async () => {
    const { listener, published } = await setup()

    listener.start({ id: '42', login: 'autre' })
    await listener.stop('42')

    expect(published).toEqual([])
  })

  it("n'envoie pas deux fois le scénario si on démarre deux fois la même chaîne", async () => {
    const { listener, published, scenario } = await setup(1)

    listener.start({ id: scenario.channelId, login: scenario.channelLogin })
    listener.start({ id: scenario.channelId, login: scenario.channelLogin })
    await listener.stop(scenario.channelId)

    expect(published.length).toBeLessThan(5)
  })

  it("s'arrête quand on le lui demande", async () => {
    const { listener, published, scenario } = await setup(50)

    listener.start({ id: scenario.channelId, login: scenario.channelLogin })
    await listener.stop(scenario.channelId)

    expect(published.length).toBeLessThan(scenario.messages.length)
  })

  it("garde l'erreur quand la publication échoue", async () => {
    const scenario = await loadReplay('calm')
    const listener = new ReplayListener({
      publish: () => {
        throw new Error('CONNECTION_CLOSED')
      },
      scenario,
      scenarioName: 'calm',
      speed: 1000,
    })

    expect(listener.failure()).toBeUndefined()

    listener.start({ id: scenario.channelId, login: scenario.channelLogin })
    // Laisse le premier message partir : stop() interrompt un replay qui n'a encore rien publié.
    await new Promise((resolve) => setTimeout(resolve, 100))
    await listener.stop(scenario.channelId)

    expect(listener.failure()?.message).toBe('CONNECTION_CLOSED')
  })

  it('une seule réplique rejoue le scénario, quel que soit leur nombre', async () => {
    const scenario = await loadReplay('calm')
    const redis = new FakeRedis()
    const counts = { a: 0, b: 0, c: 0 }
    const services = (['a', 'b', 'c'] as const).map((id) => {
      const listener = new ReplayListener({
        publish: () => {
          counts[id] += 1
        },
        scenario,
        scenarioName: 'calm',
        speed: 1000,
      })

      return new ListeningService(
        { instanceId: id } as IngestionConfig,
        new InMemoryLeaseStore(redis),
        new ReplayLiveChannelSource(scenario),
        listener,
        { clock: () => redis.now },
      )
    })

    for (const service of services) {
      await service.tick(true)
    }

    await new Promise((resolve) => setTimeout(resolve, 900))

    for (const service of services) {
      await service.stop()
    }

    expect(Object.values(counts).filter((count) => count > 0)).toEqual([scenario.messages.length])
  })
})
