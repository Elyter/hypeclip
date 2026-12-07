import { redisKeys } from '@hypeclip/redis-keys'
import { Injectable } from '@nestjs/common'

import { RedisService } from '../redis/redis.service'

export const LIVE_CHANNELS = Symbol('LIVE_CHANNELS')

export interface LiveChannels {
  /** Pour chaque identifiant, dans l'ordre : la chaîne est-elle en live ? */
  areLive(channelIds: string[]): Promise<boolean[]>
}

/** Lit `channels:live`, tenu à jour par le job-runner toutes les 60 s. */
@Injectable()
export class RedisLiveChannels implements LiveChannels {
  constructor(private readonly redis: RedisService) {}

  async areLive(channelIds: string[]): Promise<boolean[]> {
    if (channelIds.length === 0) {
      return []
    }

    const flags = await this.redis.client.smismember(redisKeys.channels.live(), ...channelIds)

    return flags.map((flag) => flag === 1)
  }
}
