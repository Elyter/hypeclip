import { Test } from '@nestjs/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AppModule } from './app.module'
import { ChatSourceService } from './chat/chat-source.service'
import { INGESTION_CONFIG, type IngestionConfig } from './config/ingestion-config'

describe('AppModule', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('démarre sans source de chat et sans NATS quand CHAT_SOURCE est vide', async () => {
    vi.stubEnv('CHAT_SOURCE', '')

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    const app = moduleRef.createNestApplication()

    await app.init()

    expect(moduleRef.get<IngestionConfig>(INGESTION_CONFIG).chatSource).toBeUndefined()
    expect(moduleRef.get(ChatSourceService)).toBeInstanceOf(ChatSourceService)

    await app.close()
  })

  it('refuse de démarrer avec une configuration invalide', async () => {
    vi.stubEnv('REPLAY_SPEED', '-1')

    await expect(Test.createTestingModule({ imports: [AppModule] }).compile()).rejects.toThrow(
      /Configuration de l'ingestion invalide/,
    )
  })
})
