import { describe, expect, it } from 'vitest'

import { loadConfig } from './config'
import { generateTestKeys } from './testing/tokens'

const newPublicKeyBase64 = () => Buffer.from(generateTestKeys().publicKeyPem).toString('base64')

describe('loadConfig', () => {
  it('a des valeurs par défaut pour le développement local', () => {
    expect(loadConfig({})).toEqual({
      corsOrigins: ['http://localhost:5173'],
      host: '127.0.0.1',
      jwtPublicKeys: [],
      natsUrl: 'nats://127.0.0.1:4222',
      port: 3000,
    })
  })

  it('lit les variables de la gateway', () => {
    const config = loadConfig({
      GATEWAY_CORS_ORIGINS: 'https://hypeclip.example, http://localhost:4173',
      GATEWAY_PORT: '8080',
      HOST: '0.0.0.0',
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
    const { publicKeyPem } = generateTestKeys()
    const config = loadConfig({ JWT_PUBLIC_KEY: Buffer.from(publicKeyPem).toString('base64') })

    expect(config.jwtPublicKeys).toHaveLength(1)
    expect(config.jwtPublicKeys[0]?.asymmetricKeyType).toBe('rsa')
  })

  it('lit plusieurs clés séparées par des virgules, pendant une rotation', () => {
    const config = loadConfig({
      JWT_PUBLIC_KEY: `${newPublicKeyBase64()}, ${newPublicKeyBase64()}`,
    })

    expect(config.jwtPublicKeys).toHaveLength(2)
  })

  it('refuse de démarrer avec une clé privée à la place de la clé publique', () => {
    const { privateKey } = generateTestKeys()
    const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

    expect(() => loadConfig({ JWT_PUBLIC_KEY: pem })).toThrow('Clé publique attendue')
  })
})
