import { bullPrefix } from '@hypeclip/redis-keys'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { DelayedError, type Job, Queue, Worker } from 'bullmq'

import { CLIP_SERVICE_CONFIG, type ClipServiceConfig } from '../config'
import { ClipCreator, ClipLockedError } from './clip-creator'

export const CLIP_QUEUE = 'clip-create'

export interface ClipJobData {
  momentId: string
}

// Chaque job peut attendre jusqu'à 60 s la confirmation de Twitch : plusieurs en parallèle.
const CONCURRENCY = 10
// 10, 20, 40, 80 s entre les essais.
export const ATTEMPTS = 5
const BACKOFF_MS = 10_000
/** Délai avant de reprendre un moment verrouillé par un autre worker (verrou de 90 s au plus). */
export const LOCKED_DELAY_MS = 30_000

/** File BullMQ des créations de clip. */
@Injectable()
export class ClipQueueService {
  private lastError: Error | undefined
  private readonly logger = new Logger(ClipQueueService.name)
  private readonly queue: Queue<ClipJobData>
  private readonly worker: Worker<ClipJobData>

  constructor(
    @Inject(CLIP_SERVICE_CONFIG) config: ClipServiceConfig,
    private readonly creator: ClipCreator,
  ) {
    // Le worker exige maxRetriesPerRequest: null. La file, non : sans file d'attente hors ligne,
    // `enqueue` échoue tout de suite si Redis est coupé au lieu de bloquer l'écoute des moments.
    this.queue = new Queue(CLIP_QUEUE, {
      connection: { enableOfflineQueue: false, url: config.redisUrl },
      prefix: bullPrefix(),
    })
    this.worker = new Worker(CLIP_QUEUE, (job, token) => this.process(job, token), {
      autorun: false,
      concurrency: CONCURRENCY,
      connection: { maxRetriesPerRequest: null, url: config.redisUrl },
      prefix: bullPrefix(),
    })

    // Sans écouteur, une erreur de connexion ferait tomber le processus. La santé la remonte.
    this.queue.on('error', (error) => this.recordError(error))
    this.worker.on('error', (error) => this.recordError(error))
    this.worker.on('failed', (job, error) => void this.onFailed(job, error))
  }

  async close(): Promise<void> {
    // Attend la fin des jobs en cours ; un job coupé par un arrêt forcé sera repris (verrou, clipId).
    await this.worker.close()
    await this.queue.close()
  }

  /** Ajoute la création du clip d'un moment. Sans effet si le job existe déjà. */
  async enqueue(momentId: string): Promise<void> {
    await this.queue.add('create', { momentId }, jobOptions(momentId))
  }

  /** Dernière erreur de connexion de BullMQ, tant que le worker ne tourne pas. La santé la remonte. */
  failure(): Error | undefined {
    return this.worker.isRunning() ? undefined : (this.lastError ?? new Error('Worker arrêté'))
  }

  /**
   * Dernier échec d'un job (essais épuisés, ou erreur levée avant que le moment soit marqué) :
   * le moment encore `pending` passe en `failed` et `clip.failed` est publié.
   */
  async onFailed(job: Job<ClipJobData> | undefined, error: Error): Promise<void> {
    // `finishedOn` n'est rempli que si BullMQ ne retentera plus le job.
    if (!job?.finishedOn) {
      return
    }

    try {
      await this.creator.abandon(job.data.momentId, error)
    } catch (abandonError) {
      this.logger.error(
        `Moment ${job.data.momentId} laissé pending après l'échec de son job`,
        (abandonError as Error).stack,
      )
    }
  }

  /** Public pour les tests. */
  async process(job: Job<ClipJobData>, token?: string): Promise<void> {
    try {
      const outcome = await this.creator.process(job.data.momentId, {
        lastAttempt: isLastAttempt(job),
      })

      this.logger.debug(`Job ${job.id} : ${outcome}`)
    } catch (error) {
      if (!(error instanceof ClipLockedError)) {
        throw error
      }

      // Remis à plus tard sans consommer d'essai : un verrou laissé par une instance tuée ne doit
      // pas épuiser les essais du job.
      await job.moveToDelayed(Date.now() + LOCKED_DELAY_MS, token)
      throw new DelayedError()
    }
  }

  start(): void {
    // Un rejet non géré arrêterait le processus : il est remonté par la santé.
    this.worker.run().catch((error: unknown) => {
      this.recordError(error instanceof Error ? error : new Error(String(error)))
    })
    this.logger.log(`Worker ${CLIP_QUEUE} démarré`)
  }

  private recordError(error: Error): void {
    this.lastError = error
    this.logger.warn(`BullMQ : ${error.message}`)
  }
}

/** Vrai si l'essai qui commence est le dernier que BullMQ accordera au job. */
export function isLastAttempt(job: Pick<Job, 'attemptsMade' | 'opts'>): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
}

/** Options de chaque job : le jobId est l'identifiant du moment, un job par moment. */
export function jobOptions(momentId: string) {
  return {
    attempts: ATTEMPTS,
    backoff: { delay: BACKOFF_MS, type: 'exponential' },
    jobId: momentId,
    removeOnComplete: 1000,
    removeOnFail: 1000,
  }
}
