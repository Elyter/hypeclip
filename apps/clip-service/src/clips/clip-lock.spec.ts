import { redisKeys, redisTtlSeconds } from '@hypeclip/redis-keys'
import { describe, expect, it, vi } from 'vitest'

import type { RedisService } from '../redis/redis.service'

import { RedisClipLock } from './clip-lock'

const MOMENT_ID = '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b'
const KEY = redisKeys.clip.creationLock(MOMENT_ID)

function setup() {
  const client = { eval: vi.fn(), set: vi.fn() }
  const lock = new RedisClipLock({ client } as unknown as RedisService)

  return { client, lock }
}

describe('RedisClipLock', () => {
  it('prend le verrou avec un jeton aléatoire, pour 90 s, s’il est libre', async () => {
    const { client, lock } = setup()
    client.set.mockResolvedValueOnce('OK')

    const token = await lock.acquire(MOMENT_ID)

    expect(token).toMatch(/^[0-9a-f-]{36}$/)
    expect(client.set).toHaveBeenCalledWith(
      KEY,
      token,
      'EX',
      redisTtlSeconds.clipCreationLock,
      'NX',
    )
  })

  it('renvoie null si un autre worker le tient', async () => {
    const { client, lock } = setup()
    client.set.mockResolvedValueOnce(null)

    await expect(lock.acquire(MOMENT_ID)).resolves.toBeNull()
  })

  it('ne prolonge et ne libère que s’il porte encore le jeton', async () => {
    const { client, lock } = setup()
    client.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(0)

    await expect(lock.extend(MOMENT_ID, 'jeton')).resolves.toBe(true)
    await expect(lock.extend(MOMENT_ID, 'jeton')).resolves.toBe(false)
    await lock.release(MOMENT_ID, 'jeton')

    expect(client.eval.mock.calls).toEqual([
      [expect.stringContaining("'expire'"), 1, KEY, 'jeton', redisTtlSeconds.clipCreationLock],
      [expect.stringContaining("'expire'"), 1, KEY, 'jeton', redisTtlSeconds.clipCreationLock],
      [expect.stringContaining("'del'"), 1, KEY, 'jeton'],
    ])
  })
})
