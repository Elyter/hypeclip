import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'

import { ChatSourceService } from './chat/chat-source.service'
import { NatsService } from './nats/nats.service'

@Controller('health')
export class HealthController {
  constructor(
    private readonly chatSource: ChatSourceService,
    private readonly nats: NatsService,
  ) {}

  /** 503 si l'ingestion s'est arrêtée (NATS fermé, replay en échec) : l'orchestrateur relance le service. */
  @Get()
  check() {
    const failure = this.nats.failure() ?? this.chatSource.failure()

    if (failure) {
      throw new ServiceUnavailableException({
        error: failure.message,
        service: 'ingestion-service',
        status: 'error',
      })
    }

    return { service: 'ingestion-service', status: 'ok' }
  }
}
