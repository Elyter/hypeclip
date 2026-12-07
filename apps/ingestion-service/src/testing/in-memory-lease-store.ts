import { redisTtlSeconds } from '@hypeclip/redis-keys'

import type { ChannelListener } from '../listening/channel-listener'
import type { LeaseStore, LiveChannel } from '../listening/lease-store'
import type { LiveChannelSource } from '../listening/live-channels'

/** Écoute factice : retient les chaînes en cours d'écoute. */
export class FakeListener implements ChannelListener {
  /** Erreur de l'écoute (Twitch injoignable...), remontée par `failure()`. */
  failed: Error | undefined
  readonly listening = new Set<string>()
  /** Nombre de démarrages à refuser avant d'accepter. */
  rejectStarts = 0
  startError: Error | undefined

  failure(): Error | undefined {
    return this.failed
  }

  start(channel: LiveChannel): void {
    if (this.startError) {
      throw this.startError
    }

    if (this.rejectStarts > 0) {
      this.rejectStarts -= 1

      throw new Error('IRC refusé')
    }

    this.listening.add(channel.id)
  }

  stop(channelId: string): Promise<void> {
    this.listening.delete(channelId)

    return Promise.resolve()
  }
}

/**
 * Un « Redis » en mémoire, avec une horloge virtuelle, partagé entre plusieurs instances simulées.
 * Les baux et les signaux de vie expirent comme les vrais (SET ... EX).
 */
export class FakeRedis {
  down = false
  /** Redis ne répond plus : les commandes restent en attente, sans erreur. */
  hang = false
  /** Instances connues (le set ingestion:instances). */
  readonly known = new Set<string>()
  live: LiveChannel[] = []
  now = 1_000_000
  private readonly beats = new Map<string, number>()
  private readonly leases = new Map<string, { expiresAt: number; owner: string }>()

  advance(ms: number): void {
    this.now += ms
  }

  beat(instanceId: string): void {
    this.beats.set(instanceId, this.now + redisTtlSeconds.ingestionInstance * 1000)
    this.known.add(instanceId)
  }

  isAlive(instanceId: string): boolean {
    return (this.beats.get(instanceId) ?? 0) > this.now
  }

  leaseOwner(channelId: string): string | undefined {
    const lease = this.leases.get(channelId)

    return lease && lease.expiresAt > this.now ? lease.owner : undefined
  }

  setLease(channelId: string, owner: string): void {
    this.leases.set(channelId, {
      expiresAt: this.now + redisTtlSeconds.ingestionLease * 1000,
      owner,
    })
  }

  unbeat(instanceId: string): void {
    this.beats.delete(instanceId)
    this.known.delete(instanceId)
  }

  unlease(channelId: string): void {
    this.leases.delete(channelId)
  }
}

export class InMemoryLeaseStore implements LeaseStore {
  constructor(private readonly redis: FakeRedis) {}

  acquire(channelId: string, instanceId: string): Promise<boolean> {
    return this.guard(() => {
      if (this.redis.leaseOwner(channelId) !== undefined) {
        return false
      }

      this.redis.setLease(channelId, instanceId)

      return true
    })
  }

  aliveInstances(): Promise<string[]> {
    return this.guard(() => {
      const alive = [...this.redis.known].filter((instance) => this.redis.isAlive(instance))

      for (const instance of this.redis.known) {
        if (!this.redis.isAlive(instance)) {
          this.redis.known.delete(instance)
        }
      }

      return alive
    })
  }

  heartbeat(instanceId: string): Promise<void> {
    return this.guard(() => {
      this.redis.beat(instanceId)
    })
  }

  leave(instanceId: string): Promise<void> {
    return this.guard(() => {
      this.redis.unbeat(instanceId)
    })
  }

  owners(channelIds: string[]): Promise<Map<string, string | undefined>> {
    return this.guard(
      () => new Map(channelIds.map((channelId) => [channelId, this.redis.leaseOwner(channelId)])),
    )
  }

  release(channelId: string, instanceId: string): Promise<void> {
    return this.guard(() => {
      if (this.redis.leaseOwner(channelId) === instanceId) {
        this.redis.unlease(channelId)
      }
    })
  }

  renew(channelId: string, instanceId: string): Promise<boolean> {
    return this.guard(() => {
      if (this.redis.leaseOwner(channelId) !== instanceId) {
        return false
      }

      this.redis.setLease(channelId, instanceId)

      return true
    })
  }

  private guard<T>(operation: () => T): Promise<T> {
    if (this.redis.hang) {
      return new Promise<T>(() => {})
    }

    if (this.redis.down) {
      return Promise.reject(new Error('Redis coupé'))
    }

    return Promise.resolve(operation())
  }
}

export class InMemoryLiveChannelSource implements LiveChannelSource {
  constructor(private readonly redis: FakeRedis) {}

  list(): Promise<LiveChannel[]> {
    return this.redis.down
      ? Promise.reject(new Error('Redis coupé'))
      : Promise.resolve(this.redis.live)
  }
}
