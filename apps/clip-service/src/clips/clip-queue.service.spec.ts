import type { Job } from 'bullmq'

import { DelayedError } from 'bullmq'
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ClipServiceConfig } from '../config'

import { type ClipCreator, ClipLockedError } from './clip-creator'
import {
  ATTEMPTS,
  type ClipJobData,
  ClipQueueService,
  isLastAttempt,
  jobOptions,
  LOCKED_DELAY_MS,
} from './clip-queue.service'

// BullMQ se connecte dès sa création : Queue et Worker sont remplacés, les erreurs restent vraies.
const bullmq = vi.hoisted(() => ({
  queues: [] as unknown[],
  resolved: () => Promise.resolve(),
  workers: [] as unknown[],
}))
vi.mock('bullmq', async (importActual) => {
  const actual = await importActual<typeof import('bullmq')>()
  const { EventEmitter: Emitter } = await import('node:events')

  class FakeQueue extends Emitter {
    add = vi.fn(bullmq.resolved)
    constructor(
      readonly name: string,
      readonly opts: unknown,
    ) {
      super()
      bullmq.queues.push(this)
    }
  }

  class FakeWorker extends Emitter {
    run = vi.fn(bullmq.resolved)
    constructor(
      readonly name: string,
      readonly processor: unknown,
      readonly opts: unknown,
    ) {
      super()
      bullmq.workers.push(this)
    }
  }

  return { ...actual, Queue: FakeQueue, Worker: FakeWorker }
})

type Fake = EventEmitter & { opts: { connection: Record<string, unknown> } }

const MOMENT_ID = '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b'
const config = { redisUrl: 'redis://127.0.0.1:1' } as ClipServiceConfig

function job(overrides: Partial<Job<ClipJobData>> = {}): Job<ClipJobData> {
  return {
    attemptsMade: 0,
    data: { momentId: MOMENT_ID },
    id: MOMENT_ID,
    moveToDelayed: vi.fn<Job['moveToDelayed']>(() => Promise.resolve()),
    opts: { attempts: ATTEMPTS },
    ...overrides,
  } as unknown as Job<ClipJobData>
}

function setup() {
  const creator = {
    abandon: vi.fn<ClipCreator['abandon']>(() => Promise.resolve()),
    process: vi.fn<ClipCreator['process']>(() => Promise.resolve('confirmed')),
  }
  const service = new ClipQueueService(config, creator as unknown as ClipCreator)
  const queue = bullmq.queues.at(-1) as Fake & { add: ReturnType<typeof vi.fn> }
  const worker = bullmq.workers.at(-1) as Fake

  return { creator, queue, service, worker }
}

describe('ClipQueueService', () => {
  beforeEach(() => {
    bullmq.queues.length = 0
    bullmq.workers.length = 0
  })

  it('ajoute un job par moment, avec 5 essais espacés', async () => {
    const { queue, service } = setup()

    await service.enqueue(MOMENT_ID)

    expect(queue.add).toHaveBeenCalledWith('create', { momentId: MOMENT_ID }, jobOptions(MOMENT_ID))
    expect(jobOptions(MOMENT_ID)).toMatchObject({
      attempts: 5,
      backoff: { delay: 10_000, type: 'exponential' },
      jobId: MOMENT_ID,
    })
  })

  it('fait échouer vite la file quand Redis est coupé, pas le worker', () => {
    const { queue, worker } = setup()

    expect(queue.opts.connection).toMatchObject({ enableOfflineQueue: false })
    expect(worker.opts.connection).toMatchObject({ maxRetriesPerRequest: null })
  })

  it('signale le dernier essai à ClipCreator', async () => {
    const { creator, service } = setup()

    await service.process(job({ attemptsMade: 3 }))
    await service.process(job({ attemptsMade: 4 }))

    expect(creator.process.mock.calls).toEqual([
      [MOMENT_ID, { lastAttempt: false }],
      [MOMENT_ID, { lastAttempt: true }],
    ])
    expect(isLastAttempt({ attemptsMade: 0, opts: {} })).toBe(true)
  })

  it('remet à plus tard un moment verrouillé, sans consommer d’essai', async () => {
    const { creator, service } = setup()
    creator.process.mockRejectedValueOnce(new ClipLockedError(MOMENT_ID))
    const moveToDelayed = vi.fn<Job['moveToDelayed']>(() => Promise.resolve())
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000)

    await expect(service.process(job({ moveToDelayed }), 'job-token')).rejects.toBeInstanceOf(
      DelayedError,
    )

    expect(moveToDelayed).toHaveBeenCalledWith(1000 + LOCKED_DELAY_MS, 'job-token')
  })

  it('laisse BullMQ retenter les autres erreurs', async () => {
    const { creator, service } = setup()
    creator.process.mockRejectedValueOnce(new Error('Redis coupé'))

    await expect(service.process(job())).rejects.toThrow('Redis coupé')
  })

  it('passe le moment en échec quand BullMQ abandonne le job', async () => {
    const { creator, worker } = setup()
    const error = new Error('Redis coupé')

    worker.emit('failed', job({ finishedOn: 1 }), error)
    await vi.waitFor(() => expect(creator.abandon).toHaveBeenCalledWith(MOMENT_ID, error))
  })

  it('ne touche pas au moment tant que BullMQ retentera le job', async () => {
    const { creator, service } = setup()

    await service.onFailed(job(), new Error('Redis coupé'))
    await service.onFailed(undefined, new Error('job inconnu'))

    expect(creator.abandon).not.toHaveBeenCalled()
  })

  it('n’arrête pas le processus si l’abandon échoue', async () => {
    const { creator, service } = setup()
    creator.abandon.mockRejectedValueOnce(new Error('Postgres coupé'))

    await expect(service.onFailed(job({ finishedOn: 1 }), new Error('x'))).resolves.toBeUndefined()
  })
})
