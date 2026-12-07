import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'

import { INGESTION_CONFIG, type IngestionConfig } from '../config/ingestion-config'
import { ListeningService } from '../listening/listening.service'
import { NatsService } from '../nats/nats.service'
import { RedisService } from '../redis/redis.service'

/** Démarre et arrête l'écoute du chat (CHAT_SOURCE). Qui écoute quoi est décidé par ListeningService. */
@Injectable()
export class ChatSourceService implements BeforeApplicationShutdown, OnApplicationBootstrap {
  private readonly logger = new Logger(ChatSourceService.name)

  constructor(
    @Inject(INGESTION_CONFIG) private readonly config: IngestionConfig,
    private readonly listening: ListeningService,
    private readonly nats: NatsService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Avant onApplicationShutdown : les écoutes doivent être arrêtées et les baux rendus avant la
   * fermeture de NATS (un message publié après échouerait) et de Redis.
   */
  async beforeApplicationShutdown(): Promise<void> {
    if (this.config.chatSource) {
      await this.listening.stop()
    }
  }

  /** Erreur qui empêche d'ingérer : Redis coupé, baux perdus, écoute en échec. La santé la remonte. */
  failure(): Error | undefined {
    if (!this.config.chatSource) {
      return undefined
    }

    return this.redis.failure() ?? this.listening.failure()
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.chatSource) {
      this.logger.log('Aucune source de chat (CHAT_SOURCE non défini) : rien à ingérer')

      return
    }

    // On échoue au démarrage plutôt qu'en silence : Redis ou NATS absent se voit tout de suite.
    await this.redis.connect()
    await this.nats.connect()
    this.logger.log(`Source « ${this.config.chatSource} », instance ${this.config.instanceId}`)
    await this.listening.start()
  }
}
