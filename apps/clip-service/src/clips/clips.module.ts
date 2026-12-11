import { TwitchClient } from '@hypeclip/twitch'
import { Module } from '@nestjs/common'

import { NatsModule } from '../nats/nats.module'
import { NatsService } from '../nats/nats.service'
import { PrismaModule } from '../prisma/prisma.module'
import { RedisModule } from '../redis/redis.module'
import { TwitchModule } from '../twitch/twitch.module'
import { ClipCreator, CLOCK, EVENT_PUBLISHER, systemClock, TWITCH_CLIPS } from './clip-creator'
import { CLIP_FEED, PrismaClipFeed } from './clip-feed'
import { CLIP_LOCK, RedisClipLock } from './clip-lock'
import { ClipQueueService } from './clip-queue.service'
import { CLIP_STORE } from './clip-store'
import { ClipsController } from './clips.controller'
import { MomentConsumerService } from './moment-consumer.service'
import { PrismaClipStore } from './prisma-clip-store'

@Module({
  controllers: [ClipsController],
  exports: [ClipQueueService, CLIP_STORE, MomentConsumerService],
  imports: [NatsModule, PrismaModule, RedisModule, TwitchModule],
  providers: [
    ClipCreator,
    ClipQueueService,
    MomentConsumerService,
    { provide: CLIP_FEED, useClass: PrismaClipFeed },
    { provide: CLIP_LOCK, useClass: RedisClipLock },
    { provide: CLIP_STORE, useClass: PrismaClipStore },
    { provide: CLOCK, useValue: systemClock },
    { provide: EVENT_PUBLISHER, useExisting: NatsService },
    { provide: TWITCH_CLIPS, useExisting: TwitchClient },
  ],
})
export class ClipsModule {}
