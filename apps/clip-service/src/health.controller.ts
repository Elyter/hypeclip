import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'

import { ClipQueueService } from './clips/clip-queue.service'
import { MomentConsumerService } from './clips/moment-consumer.service'
import { NatsService } from './nats/nats.service'
import { RedisService } from './redis/redis.service'

@Controller('health')
export class HealthController {
  constructor(
    private readonly consumer: MomentConsumerService,
    private readonly nats: NatsService,
    private readonly queue: ClipQueueService,
    private readonly redis: RedisService,
  ) {}

  /**
   * 503 si clip-service ne peut plus créer de clips (NATS fermé, Redis injoignable, worker BullMQ
   * arrêté, écoute des moments arrêtée). Il faut alors relancer le service.
   */
  @Get()
  check() {
    const failure =
      this.nats.failure() ?? this.redis.failure() ?? this.queue.failure() ?? this.consumer.failure()

    if (failure) {
      throw new ServiceUnavailableException({
        error: failure.message,
        service: 'clip-service',
        status: 'error',
      })
    }

    return { service: 'clip-service', status: 'ok' }
  }
}
