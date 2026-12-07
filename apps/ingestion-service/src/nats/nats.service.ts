import type { EventPayload, EventSubject } from '@hypeclip/contracts'

import { encodeEvent } from '@hypeclip/contracts'
import { connect, type NatsConnection } from '@nats-io/transport-node'
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'

import { INGESTION_CONFIG, type IngestionConfig } from '../config/ingestion-config'

/**
 * Connexion NATS de l'ingestion. Les événements sont publiés en JSON brut, validé par les
 * contrats : pas de ClientProxy Nest, qui enveloppe le message dans { pattern, data }.
 */
@Injectable()
export class NatsService implements OnApplicationShutdown {
  private connection: NatsConnection | undefined
  private readonly logger = new Logger(NatsService.name)

  constructor(@Inject(INGESTION_CONFIG) private readonly config: IngestionConfig) {}

  /** Se connecte une fois. Lève une erreur si NATS est injoignable : le service échoue au démarrage. */
  async connect(): Promise<void> {
    if (this.connection) {
      return
    }

    this.connection = await connect({ name: 'ingestion-service', servers: this.config.natsUrl })
    this.logger.log(`Connecté à NATS (${this.config.natsUrl})`)
  }

  /** Attend que les messages publiés soient arrivés au serveur NATS. */
  async flush(): Promise<void> {
    await this.connection?.flush()
  }

  async onApplicationShutdown(): Promise<void> {
    await this.connection?.drain()
  }

  /** Valide le payload avec son contrat, puis le publie. */
  publish<S extends EventSubject>(subject: S, payload: EventPayload<S>): void {
    if (!this.connection) {
      throw new Error("NATS n'est pas connecté : appeler connect() avant publish()")
    }

    this.connection.publish(subject, encodeEvent(subject, payload))
  }
}
