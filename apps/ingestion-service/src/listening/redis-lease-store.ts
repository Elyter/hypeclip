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
    const { client } = this.redis
    const known = await client.smembers(redisKeys.ingestion.instances())

    if (known.length === 0) {
      return []
    }

    const pipeline = client.pipeline()

    for (const instance of known) {
      pipeline.exists(redisKeys.ingestion.instance(instance))
    }

    const results = (await pipeline.exec()) ?? []
    const alive: string[] = []
    const dead: string[] = []

    for (const [index, instance] of known.entries()) {
      const [error, exists] = results[index] ?? [undefined, 0]

      if (error) {
        throw error
      }

      ;(exists === 1 ? alive : dead).push(instance)
    }

    // Une instance arrêtée sans prévenir disparaît de la liste au premier tour qui la constate.
    if (dead.length > 0) {
      await client.srem(redisKeys.ingestion.instances(), ...dead)
    }

    return alive
  }

  async heartbeat(instanceId: string): Promise<void> {
    const { client } = this.redis

    await client
      .multi()
      .set(redisKeys.ingestion.instance(instanceId), '1', 'EX', redisTtlSeconds.ingestionInstance)
      .sadd(redisKeys.ingestion.instances(), instanceId)
      .exec()
  }

  async leave(instanceId: string): Promise<void> {
    await this.redis.client
      .multi()
      .del(redisKeys.ingestion.instance(instanceId))
      .srem(redisKeys.ingestion.instances(), instanceId)
      .exec()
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
