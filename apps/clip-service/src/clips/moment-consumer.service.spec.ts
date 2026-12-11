import { encodeEvent, type MomentDetected } from '@hypeclip/contracts'
import { describe, expect, it, vi } from 'vitest'

import type { NatsService } from '../nats/nats.service'
import type { RedisService } from '../redis/redis.service'
import type { ClipQueueService } from './clip-queue.service'
import type { ClipStore } from './clip-store'

import { MomentConsumerService, RESUME_LIMIT } from './moment-consumer.service'

const MOMENT: MomentDetected = {
  baselineRate: 2,
  channelId: '1234',
  channelLogin: 'streamer_1',
  detectedAt: '2026-12-07T12:00:00.000Z',
  momentId: '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b',
  peakRate: 12,
}

function setup() {
  const store = {
    cancelCreation: vi.fn(),
    find: vi.fn(),
    markConfirmed: vi.fn(),
    markFailed: vi.fn(),
    markRequested: vi.fn(),
    pendingMomentIds: vi.fn<ClipStore['pendingMomentIds']>(() => Promise.resolve([])),
    reserveCreation: vi.fn(),
    savePending: vi.fn<ClipStore['savePending']>(() => Promise.resolve()),
  }
  const queue = { enqueue: vi.fn<ClipQueueService['enqueue']>(() => Promise.resolve()) }
  const consumer = new MomentConsumerService(
    store,
    {} as NatsService,
    queue as unknown as ClipQueueService,
    {} as RedisService,
  )

  return { consumer, queue, store }
}

describe('MomentConsumerService', () => {
  it('enregistre le moment en attente puis ajoute son job', async () => {
    const { consumer, queue, store } = setup()

    await consumer.process(encodeEvent('moment.detected', MOMENT))

    expect(store.savePending).toHaveBeenCalledWith(MOMENT)
    expect(queue.enqueue).toHaveBeenCalledWith(MOMENT.momentId)
  })

  it('ignore un message hors contrat', async () => {
    const { consumer, queue, store } = setup()

    await consumer.process(new TextEncoder().encode('{"momentId":"pas-un-uuid"}'))

    expect(store.savePending).not.toHaveBeenCalled()
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('n’ajoute pas de job si le moment n’a pas pu être enregistré', async () => {
    const { consumer, queue, store } = setup()
    store.savePending.mockRejectedValueOnce(new Error('Postgres injoignable'))

    await expect(consumer.process(encodeEvent('moment.detected', MOMENT))).resolves.toBeUndefined()
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('remet en file les moments pending au démarrage', async () => {
    const { consumer, queue, store } = setup()
    store.pendingMomentIds.mockResolvedValueOnce(['m1', 'm2'])

    await consumer.resumePending()

    expect(store.pendingMomentIds).toHaveBeenCalledWith(RESUME_LIMIT)
    expect(queue.enqueue.mock.calls).toEqual([['m1'], ['m2']])
  })

  it('démarre quand même si la reprise des moments pending échoue', async () => {
    const { consumer, queue, store } = setup()
    store.pendingMomentIds.mockRejectedValueOnce(new Error('Postgres injoignable'))

    await expect(consumer.resumePending()).resolves.toBeUndefined()
    expect(queue.enqueue).not.toHaveBeenCalled()
  })
})
