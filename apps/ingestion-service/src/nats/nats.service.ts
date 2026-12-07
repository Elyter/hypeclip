import type { EventPayload, EventSubject } from '@hypeclip/contracts'

import { encodeEvent } from '@hypeclip/contracts'
import { connect, type NatsConnection } from '@nats-io/transport-node'
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'

import { INGESTION_CONFIG, type IngestionConfig } from '../config/ingestion-config'

const DRAIN_TIMEOUT_MS = 5000

/**
 * Connexion NATS de l'ingestion. Les événements sont publiés en JSON brut, validé par les
 * contrats : pas de ClientProxy Nest, qui enveloppe le message dans { pattern, data }.
 */
@Injectable()
export class NatsService implements OnApplicationShutdown {
  private closedError: Error | undefined
  private connection: NatsConnection | undefined
  private readonly logger = new Logger(NatsService.name)
  private shuttingDown = false

  constructor(@Inject(INGESTION_CONFIG) private readonly config: IngestionConfig) {}

  /** Se connecte une fois. Lève une erreur si NATS est injoignable : le service échoue au démarrage. */
  async connect(): Promise<void> {
    if (this.connection) {
      return
    }

    // Reconnexion sans limite : un redémarrage de NATS, même long, ne coupe pas l'ingestion.
    this.connection = await connect({
      maxReconnectAttempts: -1,
      name: 'ingestion-service',
      servers: this.config.natsUrl,
    })
    this.logger.log(`Connecté à NATS (${this.config.natsUrl})`)
    void this.watchClosed(this.connection)
  }

  /** Erreur si la connexion s'est fermée hors de l'arrêt du service. La santé la remonte. */
  failure(): Error | undefined {
    return this.closedError
  }

  /** Attend que les messages publiés soient arrivés au serveur NATS. */
  async flush(): Promise<void> {
    await this.connection?.flush()
  }

  async onApplicationShutdown(): Promise<void> {
    this.shuttingDown = true
    const connection = this.connection

    if (!connection || connection.isClosed()) {
      return
    }

    // Pendant une reconnexion, drain attend le retour de NATS : on le borne pour ne pas bloquer SIGTERM.
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`drain NATS non terminé après ${DRAIN_TIMEOUT_MS} ms`))
      }, DRAIN_TIMEOUT_MS)
    })

    try {
      await Promise.race([connection.drain(), timeout])
    } catch (error) {
      this.logger.warn(`Arrêt sans drain complet : ${(error as Error).message}`)
      await connection.close()
    } finally {
      clearTimeout(timer)
    }
  }

  /** Valide le payload avec son contrat, puis le publie. */
  publish<S extends EventSubject>(subject: S, payload: EventPayload<S>): void {
    if (!this.connection) {
      throw new Error("NATS n'est pas connecté : appeler connect() avant publish()")
    }

    this.connection.publish(subject, encodeEvent(subject, payload))
  }

  private async watchClosed(connection: NatsConnection): Promise<void> {
    const error = await connection.closed()

    if (this.shuttingDown) {
      return
    }

    this.closedError = error ?? new Error('Connexion NATS fermée')
    this.logger.error(
      'Connexion NATS fermée : plus aucun message ne sera publié',
      this.closedError.stack,
    )
  }
}
