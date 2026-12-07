import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common'
import { Redis } from 'ioredis'

import { DETECTION_CONFIG, type DetectionConfig } from '../config/detection-config'
import { NatsModule } from '../nats/nats.module'
import { ChatConsumerService } from './chat-consumer.service'
import { DETECTION_STORE } from './detection-store'
import { DetectionService } from './detection.service'
import { RedisDetectionStore } from './redis-detection-store'

const REDIS_CLIENT = Symbol('REDIS_CLIENT')

@Module({
  exports: [ChatConsumerService],
  imports: [NatsModule],
  providers: [
    ChatConsumerService,
    DetectionService,
    {
      inject: [DETECTION_CONFIG],
      provide: REDIS_CLIENT,
      useFactory: (config: DetectionConfig) =>
        // Pas de reconnexion limitée ni de file d'attente infinie : une commande échoue vite,
        // le message est journalisé et le suivant est traité quand Redis revient.
        new Redis(config.redisUrl, { enableOfflineQueue: false, maxRetriesPerRequest: 1 }),
    },
    {
      inject: [REDIS_CLIENT],
      provide: DETECTION_STORE,
      useFactory: (redis: Redis) => new RedisDetectionStore(redis),
    },
  ],
})
export class DetectionModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit()
  }
}
