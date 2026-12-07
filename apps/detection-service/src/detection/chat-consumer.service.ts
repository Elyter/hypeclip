import { decodeEvent, eventSubjects } from '@hypeclip/contracts'
import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'

import { NatsService } from '../nats/nats.service'
import { DetectionService } from './detection.service'

/** Groupe de la file NATS : un message de chat n'est traité que par une instance de la détection. */
const QUEUE_GROUP = 'detection'

/** Écoute `chat.message.received`, passe chaque message à la détection et publie les moments. */
@Injectable()
export class ChatConsumerService implements BeforeApplicationShutdown, OnApplicationBootstrap {
  private consuming: Promise<void> | undefined
  private failed: Error | undefined
  private readonly logger = new Logger(ChatConsumerService.name)

  constructor(
    private readonly detection: DetectionService,
    private readonly nats: NatsService,
  ) {}

  /** Vide la file puis attend la fin du traitement, avant que Redis ne soit fermé. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.nats.onApplicationShutdown()
    await this.consuming
  }

  /** Erreur qui a arrêté l'écoute. La santé la remonte. */
  failure(): Error | undefined {
    return this.failed
  }

  async onApplicationBootstrap(): Promise<void> {
    // On échoue au démarrage plutôt qu'en silence : NATS absent se voit tout de suite.
    await this.nats.connect()
    this.logger.log(`Écoute de ${eventSubjects.chatMessageReceived}`)
    this.consuming = this.consume()
  }

  /** Se résout quand l'écoute est terminée. Utile aux tests. */
  async waitForEnd(): Promise<void> {
    await this.consuming
  }

  private async consume(): Promise<void> {
    try {
      for await (const message of this.nats.subscribe(
        eventSubjects.chatMessageReceived,
        QUEUE_GROUP,
      )) {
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
