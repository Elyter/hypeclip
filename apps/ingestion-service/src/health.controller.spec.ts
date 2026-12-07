import { ServiceUnavailableException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'

import type { ChatSourceService } from './chat/chat-source.service'
import type { NatsService } from './nats/nats.service'

import { HealthController } from './health.controller'

function controller(failures: { chat?: Error; nats?: Error } = {}) {
  const chatSource = { failure: () => failures.chat } as unknown as ChatSourceService
  const nats = { failure: () => failures.nats } as unknown as NatsService

  return new HealthController(chatSource, nats)
}

describe('HealthController', () => {
  it('répond ok avec le nom du service', () => {
    expect(controller().check()).toEqual({ service: 'ingestion-service', status: 'ok' })
  })

  it('répond 503 quand la connexion NATS est fermée', () => {
    expect(() => controller({ nats: new Error('CONNECTION_CLOSED') }).check()).toThrow(
      ServiceUnavailableException,
    )
  })

  it('répond 503 quand le replay a échoué', () => {
    expect(() => controller({ chat: new Error('boom') }).check()).toThrow(
      ServiceUnavailableException,
    )
  })
})
