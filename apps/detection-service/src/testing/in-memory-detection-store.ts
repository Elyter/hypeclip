import { redisTtlSeconds } from '@hypeclip/redis-keys'

import type { DetectionStore } from '../detection/detection-store'
import type { BaselineState } from '../detection/detector'

const COOLDOWN_MS = redisTtlSeconds.detectionCooldown * 1000

/** Même comportement que le store Redis, en mémoire : pour tester la détection sans Redis. */
export class InMemoryDetectionStore implements DetectionStore {
  private readonly baselines = new Map<string, BaselineState>()
  private readonly buckets = new Map<string, number>()
  private readonly cooldowns = new Map<string, number>()

  acquireCooldown(channelId: string, eventMs: number): Promise<boolean> {
    const current = this.cooldowns.get(channelId)

    if (current !== undefined && Math.abs(eventMs - current) < COOLDOWN_MS) {
      return Promise.resolve(false)
    }

    this.cooldowns.set(channelId, eventMs)

    return Promise.resolve(true)
  }

  bucketCounts(channelId: string, fromSecond: number, toSecond: number): Promise<number[]> {
    const counts: number[] = []

    for (let second = fromSecond; second <= toSecond; second += 1) {
      counts.push(this.buckets.get(`${channelId}:${second}`) ?? 0)
    }

    return Promise.resolve(counts)
  }

  /** Efface l'état d'une chaîne, comme si Redis avait perdu ses clés. */
  forget(channelId: string): void {
    this.baselines.delete(channelId)
  }

  incrementBucket(channelId: string, second: number): Promise<number> {
    const key = `${channelId}:${second}`
    const count = (this.buckets.get(key) ?? 0) + 1

    this.buckets.set(key, count)

    return Promise.resolve(count)
  }

  updateBaseline<T extends { state: BaselineState }>(
    channelId: string,
    compute: (current: BaselineState | null) => T,
  ): Promise<T> {
    const result = compute(this.baselines.get(channelId) ?? null)

    this.baselines.set(channelId, result.state)

    return Promise.resolve(result)
  }
}
