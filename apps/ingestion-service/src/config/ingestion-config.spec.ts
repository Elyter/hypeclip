import { describe, expect, it } from 'vitest'

import { loadIngestionConfig } from './ingestion-config'

describe('loadIngestionConfig', () => {
  it('donne des valeurs par défaut sans aucune variable', () => {
    expect(loadIngestionConfig({})).toEqual({
      chatSource: undefined,
      natsUrl: 'nats://127.0.0.1:4222',
      replayScenario: 'spike',
      replaySpeed: 1,
    })
  })

  it('lit les variables du replay', () => {
    expect(
      loadIngestionConfig({
        CHAT_SOURCE: 'replay',
        NATS_URL: 'nats://nats:4222',
        REPLAY_SCENARIO: 'slow-rise',
        REPLAY_SPEED: '20',
      }),
    ).toEqual({
      chatSource: 'replay',
      natsUrl: 'nats://nats:4222',
      replayScenario: 'slow-rise',
      replaySpeed: 20,
    })
  })

  it('traite une variable vide comme non définie', () => {
    const config = loadIngestionConfig({ CHAT_SOURCE: '', REPLAY_SCENARIO: '  ', REPLAY_SPEED: '' })

    expect(config.chatSource).toBeUndefined()
    expect(config.replayScenario).toBe('spike')
    expect(config.replaySpeed).toBe(1)
  })

  it.each([
    ['source inconnue', { CHAT_SOURCE: 'twitch' }],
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
