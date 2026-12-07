import { redisKeys, redisTtlSeconds } from '@hypeclip/redis-keys'
import { Inject, Injectable } from '@nestjs/common'

import type { LeaseStore } from './lease-store'

import { RedisService } from '../redis/redis.service'

/** Prolonge le bail seulement s'il appartient à l'instance : on ne prolonge pas celui d'un autre. */
const RENEW_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return 0
`

/** Rend le bail seulement s'il appartient à l'instance : on ne supprime pas celui d'un autre. */
const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

/**
 * Instances dont le signal de vie existe encore, et retrait des autres de la liste. En un seul
 * script : une instance qui fait son heartbeat entre la lecture et le retrait ne serait sinon
 * retirée à tort, et les autres compteraient une instance de moins pendant un tour.
 */
const ALIVE_SCRIPT = `
local alive = {}
for _, member in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  if redis.call('EXISTS', ARGV[1] .. member) == 1 then
    alive[#alive + 1] = member
  else
    redis.call('SREM', KEYS[1], member)
  end
end
return alive
`

/** Préfixe des signaux de vie, pour les construire dans le script sans quitter redisKeys. */
const INSTANCE_KEY_PREFIX = redisKeys.ingestion.instance('x').slice(0, -1)

/** Baux et signaux de vie dans Redis. Les clés sont décrites dans docs/redis.md. */
@Injectable()
export class RedisLeaseStore implements LeaseStore {
  constructor(@Inject(RedisService) private readonly redis: RedisService) {}

  async acquire(channelId: string, instanceId: string): Promise<boolean> {
    const result = await this.redis.client.set(
      redisKeys.ingestion.lease(channelId),
      instanceId,
      'EX',
      redisTtlSeconds.ingestionLease,
      'NX',
    )

    return result === 'OK'
  }

  async aliveInstances(): Promise<string[]> {
    const alive = await this.redis.client.eval(
      ALIVE_SCRIPT,
      1,
      redisKeys.ingestion.instances(),
      INSTANCE_KEY_PREFIX,
    )

    return alive as string[]
  }

  async heartbeat(instanceId: string): Promise<void> {
    const results = await this.redis.client
      .multi()
      .set(redisKeys.ingestion.instance(instanceId), '1', 'EX', redisTtlSeconds.ingestionInstance)
      .sadd(redisKeys.ingestion.instances(), instanceId)
      .exec()

    throwOnFailure(results)
  }

  async leave(instanceId: string): Promise<void> {
    const results = await this.redis.client
      .multi()
      .del(redisKeys.ingestion.instance(instanceId))
      .srem(redisKeys.ingestion.instances(), instanceId)
      .exec()

    throwOnFailure(results)
  }

  async owners(channelIds: string[]): Promise<Map<string, string | undefined>> {
    if (channelIds.length === 0) {
      return new Map()
    }

    const values = await this.redis.client.mget(
      channelIds.map((channelId) => redisKeys.ingestion.lease(channelId)),
    )

    return new Map(channelIds.map((channelId, index) => [channelId, values[index] ?? undefined]))
  }

  async release(channelId: string, instanceId: string): Promise<void> {
    await this.redis.client.eval(
      RELEASE_SCRIPT,
      1,
      redisKeys.ingestion.lease(channelId),
      instanceId,
    )
  }

  async renew(channelId: string, instanceId: string): Promise<boolean> {
    const renewed = await this.redis.client.eval(
      RENEW_SCRIPT,
      1,
      redisKeys.ingestion.lease(channelId),
      instanceId,
      redisTtlSeconds.ingestionLease,
    )

    return renewed === 1
  }
}

/** `exec()` d'une transaction ne rejette pas si une commande échoue : on lit chaque résultat. */
function throwOnFailure(results: [error: Error | null, result: unknown][] | null): void {
  for (const [error] of results ?? []) {
    if (error) {
      throw error
    }
  }
}
