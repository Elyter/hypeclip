import { describe, expect, it, vi } from 'vitest'

import type { RedisService } from '../redis/redis.service'

import { RedisLiveChannels } from './live-channels'

function setup(flags: number[] = []) {
  const smismember = vi.fn(() => Promise.resolve(flags))
  const live = new RedisLiveChannels({ client: { smismember } } as unknown as RedisService)

  return { live, smismember }
}

describe('RedisLiveChannels', () => {
  it('lit channels:live pour toutes les chaînes en une commande', async () => {
    const { live, smismember } = setup([1, 0])

    await expect(live.areLive(['1234', '5678'])).resolves.toEqual([true, false])
    expect(smismember).toHaveBeenCalledWith('channels:live', '1234', '5678')
  })

  it('n’appelle pas Redis sans chaîne', async () => {
    const { live, smismember } = setup()

    await expect(live.areLive([])).resolves.toEqual([])
    expect(smismember).not.toHaveBeenCalled()
  })
})
