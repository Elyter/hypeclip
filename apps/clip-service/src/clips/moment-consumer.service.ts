import { decodeEvent, eventSubjects } from '@hypeclip/contracts'
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common'

import { NatsService } from '../nats/nats.service'
import { RedisService } from '../redis/redis.service'
import { ClipQueueService } from './clip-queue.service'
import { CLIP_STORE, type ClipStore } from './clip-store'

/** Groupe de la file NATS : un moment n'est reçu que par une instance de clip-service. */
const QUEUE_GROUP = 'clip-service'
/** Moments `pending` remis en file au démarrage, au plus. */
export const RESUME_LIMIT = 1000

/** Écoute `moment.detected`, enregistre le moment en attente et ajoute la création de son clip. */
@Injectable()
export class MomentConsumerService implements BeforeApplicationShutdown, OnApplicationBootstrap {
  private consuming: Promise<void> | undefined
  private failed: Error | undefined
  private readonly logger = new Logger(MomentConsumerService.name)
  private subscription: ReturnType<NatsService['subscribe']> | undefined

  constructor(
    @Inject(CLIP_STORE) private readonly store: ClipStore,
    private readonly nats: NatsService,
    private readonly queue: ClipQueueService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Dans cet ordre : plus aucun nouveau moment, fin de ceux déjà reçus, fin des jobs en cours (qui
   * publient leur résultat), puis seulement la fermeture de NATS.
   */
  async beforeApplicationShutdown(): Promise<void> {
    try {
      await this.subscription?.drain()
    } catch (error) {
      this.logger.warn(`Abonnement non vidé : ${(error as Error).message}`)
    }

    await this.consuming
    await this.queue.close()
    await this.nats.onApplicationShutdown()
  }

  /** Erreur qui a arrêté l'écoute. La santé la remonte. */
  failure(): Error | undefined {
    return this.failed
  }

  async onApplicationBootstrap(): Promise<void> {
    // On échoue au démarrage plutôt qu'en silence : Redis ou NATS absent se voit tout de suite.
    await this.redis.connect()
    await this.nats.connect()
    this.queue.start()
    await this.resumePending()
    this.subscription = this.nats.subscribe(eventSubjects.momentDetected, QUEUE_GROUP)
    this.logger.log(`Écoute de ${eventSubjects.momentDetected}`)
    this.consuming = this.consume(this.subscription)
  }

  /** Traite un message reçu. Public pour les tests. */
  async process(data: Uint8Array): Promise<void> {
    let moment

    try {
      moment = decodeEvent('moment.detected', data)
    } catch (error) {
      this.logger.warn(`Moment ignoré : ${(error as Error).message}`)

      return
    }

    // Une panne de Postgres ou de Redis ne doit pas arrêter l'écoute. Un moment non enregistré est
    // perdu ; un moment enregistré mais sans job est remis en file au prochain démarrage.
    try {
      await this.store.savePending(moment)
      await this.queue.enqueue(moment.momentId)
    } catch (error) {
      this.logger.error(`Moment ${moment.momentId} non enregistré`, (error as Error).stack)
    }
  }

  /**
   * Remet en file les moments `pending` : ceux dont l'ajout du job a échoué après leur
   * enregistrement. Sans effet sur ceux qui ont déjà un job (jobId = momentId).
   */
  async resumePending(): Promise<void> {
    try {
      const momentIds = await this.store.pendingMomentIds(RESUME_LIMIT)

      for (const momentId of momentIds) {
        await this.queue.enqueue(momentId)
      }

      if (momentIds.length > 0) {
        this.logger.log(`${momentIds.length} moment(s) pending remis en file`)
      }
    } catch (error) {
      this.logger.error('Moments pending non repris au démarrage', (error as Error).stack)
    }
  }

  private async consume(subscription: AsyncIterable<{ data: Uint8Array }>): Promise<void> {
    try {
      for await (const message of subscription) {
        await this.process(message.data)
      }
    } catch (error) {
      this.failed =
        error instanceof Error
          ? error
          : new Error("L'écoute des moments a échoué", { cause: error })
      this.logger.error("L'écoute des moments s'est arrêtée", this.failed.stack)
    }
  }
}
