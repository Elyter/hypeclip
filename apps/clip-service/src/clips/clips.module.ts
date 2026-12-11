import { TwitchClient } from '@hypeclip/twitch'
import { Logger, Module } from '@nestjs/common'

import { CLIP_SERVICE_CONFIG, type ClipServiceConfig } from '../config'
import { NatsModule } from '../nats/nats.module'
import { NatsService } from '../nats/nats.service'
import { PrismaModule } from '../prisma/prisma.module'
import { RedisService } from '../redis/redis.service'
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
  exports: [ClipQueueService, CLIP_STORE, MomentConsumerService, RedisService],
  imports: [NatsModule, PrismaModule],
  providers: [
    ClipCreator,
    ClipQueueService,
    MomentConsumerService,
    RedisService,
    { provide: CLIP_FEED, useClass: PrismaClipFeed },
    { provide: CLIP_LOCK, useClass: RedisClipLock },
    { provide: CLIP_STORE, useClass: PrismaClipStore },
    { provide: CLOCK, useValue: systemClock },
    { provide: EVENT_PUBLISHER, useExisting: NatsService },
    {
      inject: [CLIP_SERVICE_CONFIG],
      provide: TWITCH_CLIPS,
      useFactory: (config: ClipServiceConfig) => {
        const logger = new Logger('TwitchClient')

        return new TwitchClient({
          ...config.twitch,
          // Le nouveau token ne vit qu'en mémoire : après un redémarrage, celui de l'env est réutilisé.
          onRefreshToken: () => {
            logger.warn(
              'Twitch a changé le refresh token du bot : mettre à jour TWITCH_BOT_REFRESH_TOKEN',
            )
          },
        })
      },
    },
  ],
})
export class ClipsModule {}
