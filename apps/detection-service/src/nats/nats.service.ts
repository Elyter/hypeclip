import type { EventPayload, EventSubject } from '@hypeclip/contracts'

import { encodeEvent } from '@hypeclip/contracts'
import { connect, type NatsConnection, type Subscription } from '@nats-io/transport-node'
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'

import { DETECTION_CONFIG, type DetectionConfig } from '../config/detection-config'

const DRAIN_TIMEOUT_MS = 5000

/**
 * Connexion NATS de la détection. Les événements circulent en JSON brut, validé par les contrats :
 * pas de ClientProxy Nest, qui enveloppe le message dans { pattern, data }.
 */
@Injectable()
export class NatsService implements OnApplicationShutdown {
  private closedError: Error | undefined
  private connection: NatsConnection | undefined
  private readonly logger = new Logger(NatsService.name)
  private shuttingDown = false

  constructor(@Inject(DETECTION_CONFIG) private readonly config: DetectionConfig) {}

  /** Se connecte une fois. Lève une erreur si NATS est injoignable : le service échoue au démarrage. */
  async connect(): Promise<void> {
    if (this.connection) {
      return
    }

    // Reconnexion sans limite : un redémarrage de NATS, même long, ne coupe pas la détection.
    this.connection = await connect({
      maxReconnectAttempts: -1,
      name: 'detection-service',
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
    this.requireConnection().publish(subject, encodeEvent(subject, payload))
  }

  /**
   * Messages d'un sujet, dans l'ordre d'arrivée. Avec `queue`, un message n'est livré qu'à une
   * seule instance du groupe : plusieurs instances de la détection ne comptent pas deux fois.
   * Pour arrêter proprement : `drain()` sur l'abonnement, qui livre les messages déjà reçus puis
   * termine l'itération, avant de vider la connexion.
   */
  subscribe(subject: EventSubject, queue: string): Subscription {
    return this.requireConnection().subscribe(subject, { queue })
  }

  private requireConnection(): NatsConnection {
    if (!this.connection) {
      throw new Error("NATS n'est pas connecté : appeler connect() avant")
    }

    return this.connection
  }

  private async watchClosed(connection: NatsConnection): Promise<void> {
    const error = await connection.closed()

    if (this.shuttingDown) {
      return
    }

    this.closedError = error ?? new Error('Connexion NATS fermée')
    this.logger.error(
      'Connexion NATS fermée : plus aucun message ne sera traité',
      this.closedError.stack,
    )
  }
}
