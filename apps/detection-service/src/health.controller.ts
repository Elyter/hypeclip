import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'

import { ChatConsumerService } from './detection/chat-consumer.service'
import { NatsService } from './nats/nats.service'
import { RedisService } from './redis/redis.service'

@Controller('health')
export class HealthController {
  constructor(
    private readonly consumer: ChatConsumerService,
    private readonly nats: NatsService,
    private readonly redis: RedisService,
  ) {}

  /**
   * 503 si la détection ne peut plus travailler (NATS fermé, Redis injoignable ou mot de passe
   * refusé, boucle d'écoute arrêtée). L'état ne revient pas
   * à ok : il faut relancer le service (healthcheck + politique de redémarrage de l'orchestrateur).
   */
  @Get()
  check() {
    const failure = this.nats.failure() ?? this.redis.failure() ?? this.consumer.failure()

    if (failure) {
      throw new ServiceUnavailableException({
        error: failure.message,
        service: 'detection-service',
        status: 'error',
      })
    }

    return { service: 'detection-service', status: 'ok' }
  }
}
