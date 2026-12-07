import { redisKeys, redisTtlSeconds } from '@hypeclip/redis-keys'
import { Redis } from 'ioredis'

import type { DetectionStore } from './detection-store'

// Atomique : deux instances qui détectent le même pic en même temps ne créent qu'un moment.
// La clé garde la date (ms) du moment qui l'a posée. Tant que le message est à moins de 90 s de
// cette date, on refuse, même si le TTL réel n'a pas expiré ou a expiré trop tôt (replay accéléré).
// Un message plus ancien que la date posée (replay relancé) est refusé aussi.
const COOLDOWN_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if current and (tonumber(ARGV[1]) - tonumber(current)) < tonumber(ARGV[2]) then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
return 1
`

const COOLDOWN_MS = redisTtlSeconds.detectionCooldown * 1000

export class RedisDetectionStore implements DetectionStore {
  constructor(private readonly redis: Redis) {}

  async acquireCooldown(channelId: string, eventMs: number): Promise<boolean> {
    const acquired = await this.redis.eval(
      COOLDOWN_SCRIPT,
      1,
      redisKeys.detection.cooldown(channelId),
      String(eventMs),
      String(COOLDOWN_MS),
      String(redisTtlSeconds.detectionCooldown),
    )

    return acquired === 1
  }

  async bucketCounts(channelId: string, fromSecond: number, toSecond: number): Promise<number[]> {
    const keys: string[] = []

    for (let second = fromSecond; second <= toSecond; second += 1) {
      keys.push(redisKeys.detection.bucket(channelId, second))
    }

    if (keys.length === 0) {
      return []
    }

    const values = await this.redis.mget(keys)

    return values.map((value) => Number(value ?? 0))
  }

  async getBaseline(channelId: string): Promise<null | number> {
    const value = await this.redis.get(redisKeys.detection.baseline(channelId))

    return value === null ? null : Number(value)
  }

  async incrementBucket(channelId: string, second: number): Promise<number> {
    const key = redisKeys.detection.bucket(channelId, second)
    const results = await this.redis
      .multi()
      .incr(key)
      .expire(key, redisTtlSeconds.detectionBucket)
      .exec()
    const count = results?.[0]?.[1]

    if (typeof count !== 'number') {
      throw new TypeError(`Réponse Redis inattendue pour ${key}`)
    }

    return count
  }

  async setBaseline(channelId: string, value: number): Promise<void> {
    await this.redis.set(redisKeys.detection.baseline(channelId), String(value))
  }
}
