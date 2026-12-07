import { redisKeys } from '@hypeclip/redis-keys'
import { Inject, Injectable, Logger } from '@nestjs/common'

import type { LiveChannel } from './lease-store'
import type { LiveChannelSource } from './live-channels'

import { RedisService } from '../redis/redis.service'

/**
 * Chaînes en live d'après Redis : `channels:live` (identifiants) et `channels:live:logins`
 * (identifiant -> login), écrits ensemble par le job-runner.
 */
@Injectable()
export class RedisLiveChannelSource implements LiveChannelSource {
  private readonly logger = new Logger(RedisLiveChannelSource.name)
  private readonly warned = new Set<string>()

  constructor(@Inject(RedisService) private readonly redis: RedisService) {}

  async list(): Promise<LiveChannel[]> {
    const { client } = this.redis
    const ids = await client.smembers(redisKeys.channels.live())

    if (ids.length === 0) {
      return []
    }

    const logins = await client.hmget(redisKeys.channels.liveLogins(), ...ids)
    const channels: LiveChannel[] = []

    for (const [index, id] of ids.entries()) {
      const login = logins[index]

      if (login) {
        channels.push({ id, login })
      } else if (!this.warned.has(id)) {
        // Une seule fois par chaîne : sans login, le chat ne peut pas être rejoint.
        this.warned.add(id)
        this.logger.warn(
          `Chaîne ${id} en live sans login dans ${redisKeys.channels.liveLogins()} : ignorée`,
        )
      }
    }

    return channels
  }
}
