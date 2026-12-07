import { beforeAll, describe, expect, it } from 'vitest'

import { loadConfig } from './config'
import { generateTestKeys, type TestKeys } from './testing/tokens'

describe('loadConfig', () => {
  let keys: TestKeys

  beforeAll(() => {
    keys = generateTestKeys()
  })

  it('a des valeurs par défaut pour le développement local', () => {
    expect(loadConfig({ JWT_PUBLIC_KEY: keys.publicKeyEnv })).toMatchObject({
      corsOrigins: ['http://localhost:5173'],
      host: '127.0.0.1',
      natsUrl: 'nats://127.0.0.1:4222',
      port: 3000,
    })
  })

  it('lit les variables de la gateway', () => {
    const config = loadConfig({
      GATEWAY_CORS_ORIGINS: 'https://hypeclip.example, http://localhost:4173',
      GATEWAY_PORT: '8080',
      HOST: '0.0.0.0',
      JWT_PUBLIC_KEY: keys.publicKeyEnv,
      NATS_URL: 'nats://nats:4222',
    })

    expect(config).toMatchObject({
      corsOrigins: ['https://hypeclip.example', 'http://localhost:4173'],
      host: '0.0.0.0',
      natsUrl: 'nats://nats:4222',
      port: 8080,
    })
  })

  it('lit la clé publique encodée en base64, comme la produit pnpm jwt:keys', () => {
    const config = loadConfig({ JWT_PUBLIC_KEY: keys.publicKeyEnv })

    expect(config.jwtPublicKeys).toHaveLength(1)
    expect(config.jwtPublicKeys[0]?.asymmetricKeyType).toBe('rsa')
  })

  it('lit plusieurs clés séparées par des virgules, pendant une rotation', () => {
    const config = loadConfig({
      JWT_PUBLIC_KEY: `${generateTestKeys().publicKeyEnv},${keys.publicKeyEnv}`,
    })

    expect(config.jwtPublicKeys).toHaveLength(2)
  })

  it('refuse de démarrer sans clé publique', () => {
    expect(() => loadConfig({})).toThrow('JWT_PUBLIC_KEY manquante')
  })

  it('refuse de démarrer avec une clé privée à la place de la clé publique', () => {
    const pem = keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

    expect(() => loadConfig({ JWT_PUBLIC_KEY: Buffer.from(pem).toString('base64') })).toThrow(
      'Clé publique attendue',
    )
  })
})
