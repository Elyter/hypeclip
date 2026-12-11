import { describe, expect, it } from 'vitest'

import { loadConfig } from './config'

const ENV = {
  DATABASE_URL: 'postgresql://clip_svc:test@localhost:5432/hypeclip?schema=clip',
  REDIS_URL: 'redis://:test@localhost:6379',
  TWITCH_BOT_CLIENT_ID: 'test-client-id',
  TWITCH_BOT_CLIENT_SECRET: 'test-client-secret',
  TWITCH_BOT_REFRESH_TOKEN: 'test-refresh-token',
}

describe('loadConfig', () => {
  it('lit la configuration avec ses valeurs par défaut', () => {
    expect(loadConfig(ENV)).toEqual({
      databaseUrl: ENV.DATABASE_URL,
      host: '127.0.0.1',
      natsUrl: 'nats://127.0.0.1:4222',
      port: 3040,
      redisUrl: ENV.REDIS_URL,
      twitch: {
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
        refreshToken: 'test-refresh-token',
      },
    })
  })

  it('refuse de démarrer sans identifiants Twitch, en nommant la variable sans sa valeur', () => {
    expect(() => loadConfig({ ...ENV, TWITCH_BOT_CLIENT_SECRET: ' ' })).toThrow(
      /TWITCH_BOT_CLIENT_SECRET/,
    )
  })

  it('n’affiche jamais la valeur d’une variable refusée', () => {
    expect(() => loadConfig({ ...ENV, CLIP_SERVICE_PORT: 'secret-value' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('secret-value') as string }),
    )
  })
})
