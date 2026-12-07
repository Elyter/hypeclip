import { redisKeys, redisTtlSeconds } from '@hypeclip/redis-keys'
import { Redis } from 'ioredis'
import { z } from 'zod'

import type { DetectionStore } from './detection-store'
import type { BaselineState } from './detector'

// Atomique : deux instances qui détectent le même pic en même temps ne créent qu'un moment.
// La clé garde la date (ms) du moment qui l'a posée : un pic à moins de 90 s de cette date, avant
// ou après, est refusé. C'est la date qui décide, pas le TTL : un replay accéléré fait avancer le
// temps du chat plus vite que l'horloge, la clé peut donc exister encore alors que 90 s de chat
// se sont écoulées. Le TTL ne sert qu'à effacer la clé.
const COOLDOWN_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if current and math.abs(tonumber(ARGV[1]) - tonumber(current)) < tonumber(ARGV[2]) then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
return 1
`

// Écrit seulement si la valeur n'a pas changé depuis la lecture (ARGV[1] vide = clé absente).
const COMPARE_AND_SET_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if (current or '') ~= ARGV[1] then
  return 0
end
redis.call('SET', KEYS[1], ARGV[2])
return 1
`

const MAX_BASELINE_ATTEMPTS = 20
const COOLDOWN_MS = redisTtlSeconds.detectionCooldown * 1000

const baselineSchema = z.object({
  rate: z.number().nonnegative(),
  samples: z.number().int().nonnegative(),
  since: z.number().int().nonnegative(),
})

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

  async updateBaseline<T extends { state: BaselineState }>(
    channelId: string,
    compute: (current: BaselineState | null) => T,
  ): Promise<T> {
    const key = redisKeys.detection.baseline(channelId)

    for (let attempt = 0; attempt < MAX_BASELINE_ATTEMPTS; attempt += 1) {
      const raw = await this.redis.get(key)
      const result = compute(parseBaseline(raw))
      const written = await this.redis.eval(
        COMPARE_AND_SET_SCRIPT,
        1,
        key,
        raw ?? '',
        JSON.stringify(result.state),
      )

      if (written === 1) {
        return result
      }
    }

    throw new Error(`Base de ${channelId} modifiée en continu : ${MAX_BASELINE_ATTEMPTS} essais`)
  }
}

/** Un état illisible (ancienne version, clé écrite à la main) vaut une chaîne inconnue. */
function parseBaseline(raw: null | string): BaselineState | null {
  if (raw === null) {
    return null
  }

  try {
    const parsed = baselineSchema.safeParse(JSON.parse(raw))

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
