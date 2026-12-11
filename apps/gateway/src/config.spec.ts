import { beforeAll, describe, expect, it } from 'vitest'

import { loadConfig } from './config'
import { generateTestKeys, type TestKeys } from './testing/tokens'

// Variables Twitch obligatoires (US1), ajoutées à chaque environnement de test.
const TWITCH = {
  TWITCH_CLIENT_ID: 'client-id',
  TWITCH_REDIRECT_URI: 'http://localhost:3000/auth/twitch/callback',
}

describe('loadConfig', () => {
  let keys: TestKeys

  beforeAll(() => {
    keys = generateTestKeys()
  })

  it('a des valeurs par défaut pour le développement local', () => {
    expect(loadConfig({ ...TWITCH, JWT_PUBLIC_KEY: keys.publicKeyEnv })).toMatchObject({
      corsOrigins: ['http://localhost:5173'],
      host: '127.0.0.1',
      natsUrl: 'nats://127.0.0.1:4222',
      port: 3000,
      swagger: true,
    })
  })

  it('masque Swagger par défaut en production', () => {
    expect(
      loadConfig({ ...TWITCH, JWT_PUBLIC_KEY: keys.publicKeyEnv, NODE_ENV: 'production' }).swagger,
    ).toBe(false)
  })

  it.each([
    ['true', 'production', true],
    ['TRUE', 'production', true],
    ['false', 'development', false],
    [' false ', undefined, false],
    ['', 'production', false],
  ])('lit GATEWAY_SWAGGER=%j avec NODE_ENV=%s', (value, nodeEnv, expected) => {
    const config = loadConfig({
      ...TWITCH,
      GATEWAY_SWAGGER: value,
      JWT_PUBLIC_KEY: keys.publicKeyEnv,
      NODE_ENV: nodeEnv,
    })

    expect(config.swagger).toBe(expected)
  })

  it('refuse de démarrer avec une valeur de GATEWAY_SWAGGER inconnue', () => {
    expect(() =>
      loadConfig({ ...TWITCH, GATEWAY_SWAGGER: 'yes', JWT_PUBLIC_KEY: keys.publicKeyEnv }),
    ).toThrow('GATEWAY_SWAGGER doit valoir true ou false')
  })

  it('lit les variables de la gateway', () => {
    const config = loadConfig({
      ...TWITCH,
      FRONT_URL: 'https://hypeclip.example',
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

  it("autorise par défaut en CORS l'origine de FRONT_URL", () => {
    const config = loadConfig({
      ...TWITCH,
      FRONT_URL: 'http://localhost:4173/',
      JWT_PUBLIC_KEY: keys.publicKeyEnv,
    })

    expect(config.corsOrigins).toEqual(['http://localhost:4173'])
  })

  it("refuse de démarrer si GATEWAY_CORS_ORIGINS n'autorise pas l'origine de FRONT_URL", () => {
    expect(() =>
      loadConfig({
        ...TWITCH,
        FRONT_URL: 'http://localhost:4173',
        GATEWAY_CORS_ORIGINS: 'http://localhost:5173',
        JWT_PUBLIC_KEY: keys.publicKeyEnv,
      }),
    ).toThrow("GATEWAY_CORS_ORIGINS doit contenir l'origine de FRONT_URL (http://localhost:4173)")
  })

  it('accepte FRONT_URL avec un chemin, tant que son origine est dans GATEWAY_CORS_ORIGINS', () => {
    const config = loadConfig({
      ...TWITCH,
      FRONT_URL: 'https://hypeclip.example/app',
      GATEWAY_CORS_ORIGINS: 'https://hypeclip.example',
      JWT_PUBLIC_KEY: keys.publicKeyEnv,
    })

    expect(config.corsOrigins).toEqual(['https://hypeclip.example'])
  })

  it('lit la clé publique encodée en base64, comme la produit pnpm jwt:keys', () => {
    const config = loadConfig({ ...TWITCH, JWT_PUBLIC_KEY: keys.publicKeyEnv })

    expect(config.jwtPublicKeys).toHaveLength(1)
    expect(config.jwtPublicKeys[0]?.asymmetricKeyType).toBe('rsa')
  })

  it('lit plusieurs clés séparées par des virgules, pendant une rotation', () => {
    const config = loadConfig({
      ...TWITCH,
      JWT_PUBLIC_KEY: `${generateTestKeys().publicKeyEnv},${keys.publicKeyEnv}`,
    })

    expect(config.jwtPublicKeys).toHaveLength(2)
  })

  it('refuse de démarrer sans clé publique', () => {
    expect(() => loadConfig({ ...TWITCH })).toThrow('JWT_PUBLIC_KEY manquante')
  })

  it('refuse de démarrer avec une clé privée à la place de la clé publique', () => {
    const pem = keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

    expect(() =>
      loadConfig({ ...TWITCH, JWT_PUBLIC_KEY: Buffer.from(pem).toString('base64') }),
    ).toThrow('Clé publique attendue')
  })

  it('lit la configuration de la connexion Twitch, avec FRONT_URL par défaut', () => {
    expect(loadConfig({ ...TWITCH, JWT_PUBLIC_KEY: keys.publicKeyEnv })).toMatchObject({
      frontUrl: 'http://localhost:5173',
      twitch: {
        clientId: 'client-id',
        redirectUri: 'http://localhost:3000/auth/twitch/callback',
      },
    })
    expect(
      loadConfig({
        ...TWITCH,
        FRONT_URL: 'https://hypeclip.example',
        JWT_PUBLIC_KEY: keys.publicKeyEnv,
      }).frontUrl,
    ).toBe('https://hypeclip.example')
  })

  it.each(['TWITCH_CLIENT_ID', 'TWITCH_REDIRECT_URI'])('refuse de démarrer sans %s', (name) => {
    expect(() => loadConfig({ ...TWITCH, JWT_PUBLIC_KEY: keys.publicKeyEnv, [name]: '' })).toThrow(
      name,
    )
  })

  it.each([
    ['TWITCH_REDIRECT_URI', 'localhost:3000/cb'],
    ['FRONT_URL', 'ftp://hypeclip.example'],
  ])("refuse un %s qui n'est pas une URL http(s)", (name, value) => {
    expect(() =>
      loadConfig({ ...TWITCH, JWT_PUBLIC_KEY: keys.publicKeyEnv, [name]: value }),
    ).toThrow(name)
  })

  it('ne lit pas le secret Twitch, réservé à user-service', () => {
    const config = loadConfig({
      ...TWITCH,
      JWT_PUBLIC_KEY: keys.publicKeyEnv,
      TWITCH_CLIENT_SECRET: 'must-not-be-read',
    })

    expect(JSON.stringify(config)).not.toContain('must-not-be-read')
  })
})
