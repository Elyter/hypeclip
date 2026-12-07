import { describe, expect, it } from 'vitest'

import type { RedisService } from '../redis/redis.service'

import { RedisLeaseStore } from './redis-lease-store'

/** Un client dont `multi().exec()` résout avec une erreur de commande, comme ioredis. */
function storeWhereExecFails(): RedisLeaseStore {
  const transaction = {
    del: () => transaction,
    exec: () =>
      Promise.resolve([
        [null, 'OK'],
        [new Error('WRONGTYPE Operation against a key holding the wrong kind of value'), undefined],
      ]),
    sadd: () => transaction,
    set: () => transaction,
    srem: () => transaction,
  }
  const redis = { client: { multi: () => transaction } } as unknown as RedisService

  return new RedisLeaseStore(redis)
}

describe('RedisLeaseStore', () => {
  it('rejette le heartbeat quand une commande de la transaction échoue', async () => {
    await expect(storeWhereExecFails().heartbeat('ing-1')).rejects.toThrow(/WRONGTYPE/)
  })

  it('rejette le départ quand une commande de la transaction échoue', async () => {
    await expect(storeWhereExecFails().leave('ing-1')).rejects.toThrow(/WRONGTYPE/)
  })
})
