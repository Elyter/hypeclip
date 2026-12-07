import { Module } from '@nestjs/common'

import { NatsModule } from '../nats/nats.module'
import { RedisService } from '../redis/redis.service'
import { ChatConsumerService } from './chat-consumer.service'
import { DETECTION_STORE } from './detection-store'
import { DetectionService } from './detection.service'
import { RedisDetectionStore } from './redis-detection-store'

@Module({
  exports: [ChatConsumerService, RedisService],
  imports: [NatsModule],
  providers: [
    ChatConsumerService,
    DetectionService,
    RedisService,
    {
      inject: [RedisService],
      provide: DETECTION_STORE,
      useFactory: (redis: RedisService) => new RedisDetectionStore(redis.client),
    },
  ],
})
export class DetectionModule {}
