import { Test } from '@nestjs/testing'
import { describe, expect, it } from 'vitest'

import { AppModule } from './app.module'
import { ChannelsController } from './channels/channels.controller'
import { ClipCreator } from './clips/clip-creator'
import { ClipQueueService } from './clips/clip-queue.service'
import { type ClipServiceConfig } from './config'
import { HealthController } from './health.controller'
import { VotesController } from './votes/votes.controller'

const config: ClipServiceConfig = {
  // Le pool Postgres ne se connecte qu'à la première requête : aucune base n'est nécessaire ici.
  databaseUrl: 'postgresql://clip_svc:secret@127.0.0.1:1/hypeclip?schema=clip',
  host: '127.0.0.1',
  natsUrl: 'nats://127.0.0.1:4222',
  port: 0,
  redisUrl: 'redis://127.0.0.1:1',
  twitch: { clientId: 'client-id', clientSecret: 'client-secret', refreshToken: 'refresh-token' },
}

describe('AppModule', () => {
  it('résout les contrôleurs et toutes leurs dépendances', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config)],
    })
      // BullMQ se connecte dès sa création : remplacé ici, il n'y a pas de Redis.
      .overrideProvider(ClipQueueService)
      .useValue({ failure: () => {} })
      .compile()

    expect(moduleRef.get(HealthController)).toBeInstanceOf(HealthController)
    expect(moduleRef.get(ClipCreator)).toBeInstanceOf(ClipCreator)
    expect(moduleRef.get(ChannelsController)).toBeInstanceOf(ChannelsController)
    expect(moduleRef.get(VotesController)).toBeInstanceOf(VotesController)
    await moduleRef.close()
  })
})
