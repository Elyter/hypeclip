import { redisTtlSeconds } from '@hypeclip/redis-keys'

import type { DetectionStore } from '../detection/detection-store'

const COOLDOWN_MS = redisTtlSeconds.detectionCooldown * 1000

/** Même comportement que le store Redis, en mémoire : pour tester la détection sans Redis. */
export class InMemoryDetectionStore implements DetectionStore {
  private readonly baselines = new Map<string, number>()
  private readonly buckets = new Map<string, number>()
  private readonly cooldowns = new Map<string, number>()

  acquireCooldown(channelId: string, eventMs: number): Promise<boolean> {
    const current = this.cooldowns.get(channelId)

    if (current !== undefined && eventMs - current < COOLDOWN_MS) {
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

  getBaseline(channelId: string): Promise<null | number> {
    return Promise.resolve(this.baselines.get(channelId) ?? null)
  }

  incrementBucket(channelId: string, second: number): Promise<number> {
    const key = `${channelId}:${second}`
    const count = (this.buckets.get(key) ?? 0) + 1

    this.buckets.set(key, count)

    return Promise.resolve(count)
  }

  setBaseline(channelId: string, value: number): Promise<void> {
    this.baselines.set(channelId, value)

    return Promise.resolve()
  }
}
