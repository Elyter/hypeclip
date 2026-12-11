import { redisKeys, redisTtlSeconds } from '@hypeclip/redis-keys'
import { Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { RedisService } from '../redis/redis.service'

/** Jeton d'injection du verrou de création. */
export const CLIP_LOCK = Symbol('CLIP_LOCK')

/** Un seul worker à la fois sur un moment, même si BullMQ relance un job jugé bloqué. */
export interface ClipLock {
  /** Renvoie un jeton si le verrou est pris, null s'il est déjà tenu par un autre worker. */
  acquire(momentId: string): Promise<null | string>
  /** Repart pour la durée complète du verrou s'il porte encore ce jeton. Renvoie false sinon. */
  extend(momentId: string, token: string): Promise<boolean>
  release(momentId: string, token: string): Promise<void>
}

// Ne supprime le verrou que s'il porte encore notre jeton : expiré puis repris par un autre
// worker, il ne doit pas être libéré à sa place.
const RELEASE_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`
const EXTEND_SCRIPT = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('expire', KEYS[1], ARGV[2]) end return 0`

@Injectable()
export class RedisClipLock implements ClipLock {
  constructor(private readonly redis: RedisService) {}

  async acquire(momentId: string): Promise<null | string> {
    const token = randomUUID()
    const result = await this.redis.client.set(
      redisKeys.clip.creationLock(momentId),
      token,
      'EX',
      redisTtlSeconds.clipCreationLock,
      'NX',
    )

    return result === 'OK' ? token : null
  }

  async extend(momentId: string, token: string): Promise<boolean> {
    const result = await this.redis.client.eval(
      EXTEND_SCRIPT,
      1,
      redisKeys.clip.creationLock(momentId),
      token,
      redisTtlSeconds.clipCreationLock,
    )

    return result === 1
  }

  async release(momentId: string, token: string): Promise<void> {
    await this.redis.client.eval(RELEASE_SCRIPT, 1, redisKeys.clip.creationLock(momentId), token)
  }
}
