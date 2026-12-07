import { decodeEvent, eventSubjects } from '@hypeclip/contracts'
import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'

import { NatsService } from '../nats/nats.service'
import { RedisService } from '../redis/redis.service'
import { DetectionService } from './detection.service'

/** Groupe de la file NATS : un message de chat n'est traité que par une instance de la détection. */
const QUEUE_GROUP = 'detection'

/** Écoute `chat.message.received`, passe chaque message à la détection et publie les moments. */
@Injectable()
export class ChatConsumerService implements BeforeApplicationShutdown, OnApplicationBootstrap {
  private consuming: Promise<void> | undefined
  private failed: Error | undefined
  private readonly logger = new Logger(ChatConsumerService.name)
  private subscription: ReturnType<NatsService['subscribe']> | undefined

  constructor(
    private readonly detection: DetectionService,
    private readonly nats: NatsService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Dans cet ordre : plus aucun nouveau message, fin du traitement de ceux déjà reçus (qui peuvent
   * encore publier un moment), puis seulement la fermeture de NATS. Vider la connexion d'abord ferait
   * échouer la publication d'un moment dont le cooldown est déjà posé : il serait perdu pour 90 s.
   */
  async beforeApplicationShutdown(): Promise<void> {
    try {
      await this.subscription?.drain()
    } catch (error) {
      this.logger.warn(`Abonnement non vidé : ${(error as Error).message}`)
    }

    await this.consuming
    await this.nats.onApplicationShutdown()
  }

  /** Erreur qui a arrêté l'écoute. La santé la remonte. */
  failure(): Error | undefined {
    return this.failed
  }

  async onApplicationBootstrap(): Promise<void> {
    // On échoue au démarrage plutôt qu'en silence : Redis ou NATS absent se voit tout de suite.
    // Redis d'abord : aucun message n'est reçu tant que le stockage n'est pas prêt.
    await this.redis.connect()
    await this.nats.connect()
    this.subscription = this.nats.subscribe(eventSubjects.chatMessageReceived, QUEUE_GROUP)
    this.logger.log(`Écoute de ${eventSubjects.chatMessageReceived}`)
    this.consuming = this.consume(this.subscription)
  }

  /** Se résout quand l'écoute est terminée. Utile aux tests. */
  async waitForEnd(): Promise<void> {
    await this.consuming
  }

  private async consume(subscription: AsyncIterable<{ data: Uint8Array }>): Promise<void> {
    try {
      for await (const message of subscription) {
        await this.process(message.data)
      }
    } catch (error) {
      this.failed =
        error instanceof Error ? error : new Error("L'écoute du chat a échoué", { cause: error })
      this.logger.error("L'écoute du chat s'est arrêtée", this.failed.stack)
    }
  }

  /** Un message invalide ou une panne passagère de Redis ne doivent pas arrêter l'écoute. */
  private async process(data: Uint8Array): Promise<void> {
    let message

    try {
      message = decodeEvent('chat.message.received', data)
    } catch (error) {
      this.logger.warn(`Message de chat ignoré : ${(error as Error).message}`)

      return
    }

    try {
      const moment = await this.detection.handle(message)

      if (moment) {
        this.nats.publish('moment.detected', moment)
        this.logger.log(
          `Moment ${moment.momentId} sur ${moment.channelLogin} : ${moment.peakRate.toFixed(1)} msg/s ` +
            `pour une base de ${moment.baselineRate.toFixed(1)}`,
        )
      }
    } catch (error) {
      this.logger.error(`Message ${message.messageId} non traité`, (error as Error).stack)
    }
  }
}
