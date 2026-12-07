import { Module } from '@nestjs/common'

import { PrismaModule } from '../prisma/prisma.module'
import { RedisModule } from '../redis/redis.module'
import { TwitchModule } from '../twitch/twitch.module'
import { CHANNEL_STORE, PrismaChannelStore } from './channel-store'
import { ChannelsController } from './channels.controller'
import { LIVE_CHANNELS, RedisLiveChannels } from './live-channels'

@Module({
  controllers: [ChannelsController],
  imports: [PrismaModule, RedisModule, TwitchModule],
  providers: [
    { provide: CHANNEL_STORE, useClass: PrismaChannelStore },
    { provide: LIVE_CHANNELS, useClass: RedisLiveChannels },
  ],
})
export class ChannelsModule {}
