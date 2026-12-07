import { ServiceUnavailableException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'

import type { ChatConsumerService } from './detection/chat-consumer.service'
import type { NatsService } from './nats/nats.service'

import { HealthController } from './health.controller'

function controller(failures: { consumer?: Error; nats?: Error } = {}) {
  const consumer = { failure: () => failures.consumer } as unknown as ChatConsumerService
  const nats = { failure: () => failures.nats } as unknown as NatsService

  return new HealthController(consumer, nats)
}

describe('HealthController', () => {
  it('répond ok avec le nom du service', () => {
    expect(controller().check()).toEqual({ service: 'detection-service', status: 'ok' })
  })

  it('répond 503 quand la connexion NATS est fermée', () => {
    expect(() => controller({ nats: new Error('CONNECTION_CLOSED') }).check()).toThrow(
      ServiceUnavailableException,
    )
  })

  it("répond 503 quand l'écoute du chat s'est arrêtée", () => {
    expect(() => controller({ consumer: new Error('boom') }).check()).toThrow(
      ServiceUnavailableException,
    )
  })
})
