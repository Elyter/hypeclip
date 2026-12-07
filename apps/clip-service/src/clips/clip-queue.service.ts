import { bullPrefix } from '@hypeclip/redis-keys'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { type Job, Queue, Worker } from 'bullmq'

import { CLIP_SERVICE_CONFIG, type ClipServiceConfig } from '../config'
import { ClipCreator } from './clip-creator'

export const CLIP_QUEUE = 'clip-create'

export interface ClipJobData {
  momentId: string
}

// Chaque job peut attendre jusqu'à 60 s la confirmation de Twitch : plusieurs en parallèle.
const CONCURRENCY = 10
// 10, 20, 40, 80 s entre les essais : plus que les 90 s du verrou de création, qu'un worker
// arrêté en plein job laisse derrière lui.
const ATTEMPTS = 5
const BACKOFF_MS = 10_000

/** File BullMQ des créations de clip. Le jobId est l'identifiant du moment : un job par moment. */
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
    // maxRetriesPerRequest: null est exigé par BullMQ pour les connexions des workers.
    const connection = { maxRetriesPerRequest: null, url: config.redisUrl }

    this.queue = new Queue(CLIP_QUEUE, { connection, prefix: bullPrefix() })
    this.worker = new Worker(CLIP_QUEUE, (job) => this.process(job), {
      autorun: false,
      concurrency: CONCURRENCY,
      connection,
      prefix: bullPrefix(),
    })

    // Sans écouteur, une erreur de connexion ferait tomber le processus. La santé la remonte.
    this.queue.on('error', (error) => this.recordError(error))
    this.worker.on('error', (error) => this.recordError(error))
  }

  async close(): Promise<void> {
    // Attend la fin des jobs en cours ; un job coupé par un arrêt forcé sera repris (verrou, clipId).
    await this.worker.close()
    await this.queue.close()
  }

  /** Ajoute la création du clip d'un moment. Sans effet si le job existe déjà. */
  async enqueue(momentId: string): Promise<void> {
    await this.queue.add(
      'create',
      { momentId },
      {
        attempts: ATTEMPTS,
        backoff: { delay: BACKOFF_MS, type: 'exponential' },
        jobId: momentId,
        removeOnComplete: 1000,
        removeOnFail: 1000,
      },
    )
  }

  /** Dernière erreur de connexion de BullMQ, tant que le worker ne tourne pas. La santé la remonte. */
  failure(): Error | undefined {
    return this.worker.isRunning() ? undefined : (this.lastError ?? new Error('Worker arrêté'))
  }

  start(): void {
    void this.worker.run()
    this.logger.log(`Worker ${CLIP_QUEUE} démarré`)
  }

  private async process(job: Job<ClipJobData>): Promise<void> {
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
    const outcome = await this.creator.process(job.data.momentId, { lastAttempt })

    this.logger.debug(`Job ${job.id} : ${outcome}`)
  }

  private recordError(error: Error): void {
    this.lastError = error
    this.logger.warn(`BullMQ : ${error.message}`)
  }
}
