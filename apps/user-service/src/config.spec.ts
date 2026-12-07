import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { loadConfig } from './config'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})

const env = {
  DATABASE_URL: 'postgresql://identity_svc:secret@localhost:5432/hypeclip?schema=identity',
  JWT_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
}

describe('loadConfig', () => {
  it('applique les valeurs par défaut du développement local', () => {
    expect(loadConfig(env)).toMatchObject({
      databaseUrl: env.DATABASE_URL,
      host: '127.0.0.1',
      natsUrl: 'nats://127.0.0.1:4222',
      port: 3010,
    })
  })

  it("lit le port, l'hôte et NATS dans l'environnement", () => {
    expect(
      loadConfig({
        ...env,
        HOST: '0.0.0.0',
        NATS_URL: 'nats://nats:4222',
        USER_SERVICE_PORT: '4010',
      }),
    ).toMatchObject({ host: '0.0.0.0', natsUrl: 'nats://nats:4222', port: 4010 })
  })

  it('charge la clé privée de signature', () => {
    expect(loadConfig(env).jwtPrivateKey.type).toBe('private')
  })

  it('échoue sans DATABASE_URL', () => {
    expect(() => loadConfig({ ...env, DATABASE_URL: '' })).toThrow(/DATABASE_URL/)
  })

  it('échoue sans clé privée', () => {
    expect(() => loadConfig({ ...env, JWT_PRIVATE_KEY: undefined })).toThrow(/JWT_PRIVATE_KEY/)
  })

  it('refuse la clé publique à la place de la clé privée', () => {
    expect(() => loadConfig({ ...env, JWT_PRIVATE_KEY: publicKey })).toThrow()
  })
})
