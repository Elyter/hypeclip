import { ServiceUnavailableException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'

import type { ClipQueueService } from './clips/clip-queue.service'
import type { MomentConsumerService } from './clips/moment-consumer.service'
import type { NatsService } from './nats/nats.service'
import type { RedisService } from './redis/redis.service'

import { HealthController } from './health.controller'

function controller(failures: { queue?: Error; redis?: Error } = {}) {
  const ok = { failure: () => {} }

  return new HealthController(
    ok as unknown as MomentConsumerService,
    ok as unknown as NatsService,
    { failure: () => failures.queue } as unknown as ClipQueueService,
    { failure: () => failures.redis } as unknown as RedisService,
  )
}

describe('HealthController', () => {
  it('répond ok avec le nom du service', () => {
    expect(controller().check()).toEqual({ service: 'clip-service', status: 'ok' })
  })

  it('répond 503 quand le worker BullMQ est arrêté', () => {
    expect(() => controller({ queue: new Error('Worker arrêté') }).check()).toThrow(
      ServiceUnavailableException,
    )
  })
})
