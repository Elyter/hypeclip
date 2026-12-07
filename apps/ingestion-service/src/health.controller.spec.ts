import { Test } from '@nestjs/testing'
import { describe, expect, it } from 'vitest'

import { HealthController } from './health.controller'

describe('HealthController', () => {
  it('répond ok avec le nom du service', async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [HealthController] }).compile()

    expect(moduleRef.get(HealthController).check()).toEqual({
      service: 'ingestion-service',
      status: 'ok',
    })
  })
})
