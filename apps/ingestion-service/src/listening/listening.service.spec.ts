import { Logger } from '@nestjs/common'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { IngestionConfig } from '../config/ingestion-config'
import type { LiveChannel } from './lease-store'

import {
  FakeListener,
  FakeRedis,
  InMemoryLeaseStore,
  InMemoryLiveChannelSource,
} from '../testing/in-memory-lease-store'
import { ListeningService } from './listening.service'

const TICK_MS = 3000

interface Node {
  id: string
  listener: FakeListener
  service: ListeningService
}

/** Des instances qui partagent un même Redis virtuel et une même horloge. */
function createCluster(redis: FakeRedis) {
  const nodes = new Map<string, Node>()

  const cluster = {
    /** Fait avancer le temps de `ms`, par tours de 3 s, chaque instance vivante jouant son tour. */
    async advance(ms: number, onStep?: () => void): Promise<void> {
      for (let elapsed = 0; elapsed < ms; elapsed += TICK_MS) {
        redis.advance(TICK_MS)

        for (const node of nodes.values()) {
          await node.service.tick()
        }

        onStep?.()
      }
    },
    /** Les chaînes écoutées, avec le nombre d'instances qui les écoutent. */
    coverage(): Map<string, number> {
      const counts = new Map<string, number>()

      for (const { listener } of nodes.values()) {
        for (const channelId of listener.listening) {
          counts.set(channelId, (counts.get(channelId) ?? 0) + 1)
        }
      }

      return counts
    },
    /** Arrêt brutal : plus aucun tour, plus aucune écoute, bail et signal de vie expirent seuls. */
    crash(id: string): void {
      nodes.delete(id)
    },
    /** Nombre de chaînes de chaque instance. */
    loads(): number[] {
      return [...nodes.values()]
        .map(({ listener }) => listener.listening.size)
        .toSorted((a, b) => a - b)
    },
    nodes,
    async spawn(id: string): Promise<Node> {
      const listener = new FakeListener()
      const service = new ListeningService(
        { instanceId: id } as IngestionConfig,
        new InMemoryLeaseStore(redis),
        new InMemoryLiveChannelSource(redis),
        listener,
        { clock: () => redis.now, intervalMs: TICK_MS },
      )
      const node = { id, listener, service }

      nodes.set(id, node)
      await service.tick(true)

      return node
    },
  }

  return cluster
}

function expectBalanced(cluster: ReturnType<typeof createCluster>): void {
  const loads = cluster.loads()

  expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(1)
}

function expectExclusive(cluster: ReturnType<typeof createCluster>): void {
  for (const [channelId, count] of cluster.coverage()) {
    expect(count, `chaîne ${channelId} écoutée ${count} fois`).toBe(1)
  }
}

function liveChannels(count: number): LiveChannel[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(1000 + index),
    login: `chaine_${index}`,
  }))
}

// Générateur à graine fixe : le test est reproductible.
function random(seed: number): () => number {
  let state = seed

  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0

    return state / 2 ** 32
  }
}

describe('ListeningService', () => {
  // Les logs de coordination (des centaines dans la simulation) couvriraient le résultat des tests.
  beforeAll(() => {
    Logger.overrideLogger(false)
  })

  it('écoute toutes les chaînes quand elle est seule', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(5)

    const cluster = createCluster(redis)
    const { listener } = await cluster.spawn('a')

    expect([...listener.listening].toSorted((a, b) => a.localeCompare(b))).toEqual(
      redis.live.map((channel) => channel.id),
    )
  })

  it('répartit 10 chaînes entre 3 instances, chacune écoutée par une seule', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(10)

    const cluster = createCluster(redis)

    await cluster.spawn('a')
    await cluster.spawn('b')
    await cluster.spawn('c')
    await cluster.advance(30_000)

    expect(cluster.coverage().size).toBe(10)
    expectExclusive(cluster)
    expect(cluster.loads()).toEqual([3, 3, 4])
  })

  it('rééquilibre quand une instance arrive alors que la première a tout pris', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(10)

    const cluster = createCluster(redis)

    await cluster.spawn('a')
    expect(cluster.loads()).toEqual([10])

    await cluster.spawn('b')
    await cluster.advance(30_000)

    expect(cluster.loads()).toEqual([5, 5])
    expect(cluster.coverage().size).toBe(10)
    expectExclusive(cluster)
  })

  it('corrige un départ déséquilibré (2, 2, 0) à une chaîne près', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(4)

    const cluster = createCluster(redis)

    await cluster.spawn('a')
    await cluster.spawn('b')
    await cluster.advance(TICK_MS)

    expect(cluster.loads()).toEqual([2, 2])

    await cluster.spawn('c')
    await cluster.advance(30_000)

    expect(cluster.coverage().size).toBe(4)
    expectExclusive(cluster)
    expectBalanced(cluster)
  })

  it("reprend les chaînes d'une instance arrêtée brutalement en moins de 15 s, sans double écoute", async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(9)

    const cluster = createCluster(redis)

    await cluster.spawn('a')
    await cluster.spawn('b')
    await cluster.spawn('c')
    await cluster.advance(30_000)
    expect(cluster.loads()).toEqual([3, 3, 3])

    cluster.crash('c')

    // Les écoutes de c disparaissent avec le processus : seules a et b comptent.
    let recoveredAfter: number | undefined

    for (let elapsed = TICK_MS; elapsed <= 30_000; elapsed += TICK_MS) {
      await cluster.advance(TICK_MS, () => {
        expectExclusive(cluster)
      })

      if (recoveredAfter === undefined && cluster.coverage().size === 9) {
        recoveredAfter = elapsed
      }
    }

    expect(recoveredAfter).toBeDefined()
    expect(recoveredAfter).toBeLessThanOrEqual(15_000)
    expect(cluster.loads()).toEqual([4, 5])
  })

  it("reprend les chaînes tout de suite quand une instance s'arrête proprement", async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(6)

    const cluster = createCluster(redis)
    const a = await cluster.spawn('a')

    await cluster.spawn('b')
    await cluster.advance(30_000)
    expect(cluster.loads()).toEqual([3, 3])

    await a.service.stop()
    cluster.crash('a')

    expect(a.listener.listening.size).toBe(0)

    await cluster.advance(TICK_MS)

    expect(cluster.loads()).toEqual([6])
    expect(redis.known.has('a')).toBe(false)
  })

  it("arrête d'écouter une chaîne qui n'est plus en live et rend son bail", async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(3)

    const cluster = createCluster(redis)
    const { listener } = await cluster.spawn('a')
    const gone = redis.live[0] as LiveChannel

    redis.live = redis.live.slice(1)
    await cluster.advance(TICK_MS)

    expect(listener.listening.has(gone.id)).toBe(false)
    expect(listener.listening.size).toBe(2)
    expect(redis.leaseOwner(gone.id)).toBeUndefined()
  })

  it('écoute une chaîne qui passe en live', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(1)

    const cluster = createCluster(redis)
    const { listener } = await cluster.spawn('a')

    redis.live = liveChannels(2)
    await cluster.advance(TICK_MS)

    expect(listener.listening.size).toBe(2)
  })

  it('garde ses baux vivants tour après tour', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(4)

    const cluster = createCluster(redis)

    await cluster.spawn('a')
    await cluster.advance(120_000)

    for (const channel of redis.live) {
      expect(redis.leaseOwner(channel.id)).toBe('a')
    }
  })

  describe('quand Redis est coupé', () => {
    it("cesse d'écouter avant l'expiration du bail, pour ne pas écouter à deux", async () => {
      const redis = new FakeRedis()

      redis.live = liveChannels(3)

      const cluster = createCluster(redis)
      const { listener, service } = await cluster.spawn('a')

      redis.down = true
      await cluster.advance(TICK_MS * 2)
      // 6 s sans renouvellement : le bail (10 s) vit encore, l'écoute continue.
      expect(listener.listening.size).toBe(3)

      await cluster.advance(TICK_MS * 1)
      // 9 s : au-delà de la garde de 8 s, avant les 10 s du bail.
      expect(listener.listening.size).toBe(0)
      expect(service.failure()).toBeUndefined()

      await cluster.advance(TICK_MS * 1)
      expect(service.failure()?.message).toMatch(/Baux des chaînes non renouvelés/)
    })

    it("reprend l'écoute au retour de Redis, sans doublon", async () => {
      const redis = new FakeRedis()

      redis.live = liveChannels(3)

      const cluster = createCluster(redis)
      const { listener, service } = await cluster.spawn('a')

      redis.down = true
      await cluster.advance(TICK_MS * 5)
      redis.down = false
      await cluster.advance(TICK_MS * 2)

      expect([...listener.listening].toSorted((a, b) => a.localeCompare(b))).toEqual(
        redis.live.map((channel) => channel.id),
      )
      expect(service.failure()).toBeUndefined()
      expectExclusive(cluster)
    })

    it('laisse la chaîne à une autre instance qui l’a prise entre-temps', async () => {
      const redis = new FakeRedis()

      redis.live = liveChannels(2)

      const cluster = createCluster(redis)
      const a = await cluster.spawn('a')

      redis.down = true
      await cluster.advance(TICK_MS * 4)
      redis.down = false
      // b arrive : a n'a plus rien, b prend les deux chaînes libres.
      await cluster.spawn('b')
      await cluster.advance(TICK_MS * 8)

      expectExclusive(cluster)
      expect(cluster.coverage().size).toBe(2)
      expect(a.listener.listening.size).toBe(1)
    })

    it('échoue au démarrage si Redis est injoignable', async () => {
      const redis = new FakeRedis()

      redis.down = true

      await expect(createCluster(redis).spawn('a')).rejects.toThrow('Redis coupé')
    })
  })

  it('reprend les baux à son nom après un redémarrage avec la même identité', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(3)

    const cluster = createCluster(redis)

    await cluster.spawn('a')
    cluster.crash('a')

    const { listener } = await cluster.spawn('a')

    expect(listener.listening.size).toBe(3)
  })

  it('ne reprend pas un bail à son nom qui a expiré entre la lecture et le renouvellement', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(1)
    redis.setLease(redis.live[0]!.id, 'a')

    class ExpiringStore extends InMemoryLeaseStore {
      override renew(): Promise<boolean> {
        return Promise.resolve(false)
      }
    }

    const listener = new FakeListener()
    const service = new ListeningService(
      { instanceId: 'a' } as IngestionConfig,
      new ExpiringStore(redis),
      new InMemoryLiveChannelSource(redis),
      listener,
      { clock: () => redis.now },
    )

    await service.tick(true)

    // Le bail n'est plus à nous : pas d'écoute (une autre instance pourrait déjà l'avoir prise).
    expect(service.heldChannels()).toEqual([])
    expect(listener.listening.size).toBe(0)
  })

  it("ne compte pas une écoute qui n'a pas démarré dans le nombre de chaînes prises", async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(4)
    // Une deuxième instance vivante : la part est de 2 chaînes.
    redis.beat('b')

    const cluster = createCluster(redis)
    const listener = new FakeListener()

    listener.rejectStarts = 1

    const service = new ListeningService(
      { instanceId: 'a' } as IngestionConfig,
      new InMemoryLeaseStore(redis),
      new InMemoryLiveChannelSource(redis),
      listener,
      { clock: () => redis.now },
    )

    await service.tick(true)

    expect(cluster.nodes.size).toBe(0)
    expect(listener.listening.size).toBe(2)
  })

  it('rend ses chaînes quand son écoute est en échec, pour que les autres les prennent', async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(4)

    const cluster = createCluster(redis)
    const a = await cluster.spawn('a')

    expect(a.listener.listening.size).toBe(4)

    a.listener.failed = new Error('Chat Twitch injoignable depuis 61 s')
    await cluster.advance(TICK_MS)

    expect(a.listener.listening.size).toBe(0)
    expect(a.service.failure()?.message).toMatch(/injoignable/)
    expect(redis.live.map((channel) => redis.leaseOwner(channel.id))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])

    // Une instance en bonne santé les reprend, la première n'en reprend aucune.
    const b = await cluster.spawn('b')

    await cluster.advance(TICK_MS * 3)

    expect(b.listener.listening.size).toBe(4)
    expect(a.listener.listening.size).toBe(0)
  })

  describe('quand Redis ne répond plus (commandes sans réponse)', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it("la garde coupe l'écoute avant l'expiration du bail, même si le tour est bloqué", async () => {
      vi.useFakeTimers()

      const redis = new FakeRedis()

      redis.live = liveChannels(3)

      const listener = new FakeListener()
      const service = new ListeningService(
        { instanceId: 'a' } as IngestionConfig,
        new InMemoryLeaseStore(redis),
        new InMemoryLiveChannelSource(redis),
        listener,
        { intervalMs: 3000 },
      )

      await service.start()
      expect(listener.listening.size).toBe(3)

      redis.hang = true
      // Le tour suivant se bloque sur le heartbeat : seule la garde, sur son minuteur, peut agir.
      await vi.advanceTimersByTimeAsync(3000)
      expect(listener.listening.size).toBe(3)

      await vi.advanceTimersByTimeAsync(6000)
      // 9 s après le dernier renouvellement : avant les 10 s du bail.
      expect(listener.listening.size).toBe(0)

      redis.hang = false
      await service.stop()
    })
  })

  it("rend le bail quand l'écoute ne peut pas démarrer, pour qu'une autre instance essaie", async () => {
    const redis = new FakeRedis()

    redis.live = liveChannels(1)

    const cluster = createCluster(redis)
    const a = await cluster.spawn('a')

    a.listener.listening.clear()
    cluster.crash('a')
    redis.unlease(redis.live[0]!.id)

    const listener = new FakeListener()

    listener.startError = new Error('IRC refusé')

    const failing = new ListeningService(
      { instanceId: 'b' } as IngestionConfig,
      new InMemoryLeaseStore(redis),
      new InMemoryLiveChannelSource(redis),
      listener,
      { clock: () => redis.now },
    )

    await failing.tick(true)
    await Promise.resolve()

    expect(failing.heldChannels()).toEqual([])
    expect(redis.leaseOwner(redis.live[0]!.id)).toBeUndefined()
  })

  describe('simulation aléatoire', () => {
    it.each([1, 2, 3, 4, 5])(
      'arrivées, pannes et chaînes qui bougent (graine %i) : jamais deux écoutes, puis répartition à une chaîne près',
      async (seed) => {
        const next = random(seed)
        const redis = new FakeRedis()
        const cluster = createCluster(redis)
        let counter = 0

        redis.live = liveChannels(25)

        for (let step = 0; step < 60; step += 1) {
          const roll = next()

          if (roll < 0.25 || cluster.nodes.size === 0) {
            counter += 1
            await cluster.spawn(`i${counter}`)
          } else if (roll < 0.4 && cluster.nodes.size > 1) {
            const ids = [...cluster.nodes.keys()]

            cluster.crash(ids[Math.floor(next() * ids.length)] as string)
          } else if (roll < 0.55) {
            redis.live = liveChannels(10 + Math.floor(next() * 30))
          }

          await cluster.advance(TICK_MS * (1 + Math.floor(next() * 3)), () => {
            expectExclusive(cluster)
          })
        }

        // Plus aucun changement : au bout de 40 s tout est écouté une fois, équitablement.
        await cluster.advance(40_000)

        expect(cluster.coverage().size).toBe(redis.live.length)
        expectExclusive(cluster)
        expectBalanced(cluster)
      },
    )
  })
})
