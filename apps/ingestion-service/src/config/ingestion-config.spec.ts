import { describe, expect, it } from 'vitest'

import { loadIngestionConfig } from './ingestion-config'

describe('loadIngestionConfig', () => {
  it('donne des valeurs par défaut sans aucune variable', () => {
    expect(loadIngestionConfig({})).toEqual({
      chatSource: undefined,
      instanceId: expect.stringMatching(/^ing-[0-9a-f-]{36}$/) as string,
      natsUrl: 'nats://127.0.0.1:4222',
      redisUrl: undefined,
      replayScenario: 'spike',
      replaySpeed: 1,
    })
  })

  it('lit les variables du replay', () => {
    expect(
      loadIngestionConfig({
        CHAT_SOURCE: 'replay',
        INGESTION_INSTANCE_ID: 'ing-1',
        NATS_URL: 'nats://nats:4222',
        REDIS_URL: 'redis://:secret@redis:6379',
        REPLAY_SCENARIO: 'slow-rise',
        REPLAY_SPEED: '20',
      }),
    ).toEqual({
      chatSource: 'replay',
      instanceId: 'ing-1',
      natsUrl: 'nats://nats:4222',
      redisUrl: 'redis://:secret@redis:6379',
      replayScenario: 'slow-rise',
      replaySpeed: 20,
    })
  })

  it('accepte la source twitch', () => {
    expect(
      loadIngestionConfig({ CHAT_SOURCE: 'twitch', REDIS_URL: 'redis://redis' }).chatSource,
    ).toBe('twitch')
  })

  it('donne une identité différente à chaque démarrage', () => {
    expect(loadIngestionConfig({}).instanceId).not.toBe(loadIngestionConfig({}).instanceId)
  })

  it.each(['replay', 'twitch'])('exige REDIS_URL avec la source %s', (source) => {
    expect(() => loadIngestionConfig({ CHAT_SOURCE: source })).toThrow(/REDIS_URL/)
  })

  it('traite une variable vide comme non définie', () => {
    const config = loadIngestionConfig({ CHAT_SOURCE: '', REPLAY_SCENARIO: '  ', REPLAY_SPEED: '' })

    expect(config.chatSource).toBeUndefined()
    expect(config.replayScenario).toBe('spike')
    expect(config.replaySpeed).toBe(1)
  })

  it.each([
    ['source inconnue', { CHAT_SOURCE: 'irc' }],
    ['identité avec un séparateur de clé', { INGESTION_INSTANCE_ID: 'ing:1' }],
    ['identité trop longue', { INGESTION_INSTANCE_ID: 'a'.repeat(65) }],
    ['vitesse nulle', { REPLAY_SPEED: '0' }],
    ['vitesse négative', { REPLAY_SPEED: '-2' }],
    ['vitesse trop faible', { REPLAY_SPEED: '0.001' }],
    ['vitesse inférieure à 1 (ralentir)', { REPLAY_SPEED: '0.5' }],
    ['vitesse absurde', { REPLAY_SPEED: '100000' }],
    ['vitesse non numérique', { REPLAY_SPEED: 'vite' }],
    ['scénario avec un chemin', { REPLAY_SCENARIO: '../secret' }],
    ['scénario avec une majuscule', { REPLAY_SCENARIO: 'Spike' }],
  ])('refuse %s', (_label, env) => {
    expect(() => loadIngestionConfig(env)).toThrow(/Configuration de l'ingestion invalide/)
  })
})
