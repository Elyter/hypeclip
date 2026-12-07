import { createPublicKey, generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { keyId, loadPrivateKey, loadPublicKey, readPemFromEnv, readPemsFromEnv } from './keys.js'
import { generateTestKeys } from './test-keys.js'

const { privateKey, publicKey } = generateTestKeys()

describe('readPemFromEnv', () => {
  it('décode un PEM encodé en base64', () => {
    const env = { JWT_PUBLIC_KEY: Buffer.from(publicKey).toString('base64') }

    expect(readPemFromEnv('JWT_PUBLIC_KEY', env)).toBe(publicKey.trim())
  })

  it(String.raw`accepte un PEM dont les retours à la ligne sont écrits \n`, () => {
    const env = { JWT_PUBLIC_KEY: publicKey.trim().replaceAll('\n', String.raw`\n`) }

    expect(readPemFromEnv('JWT_PUBLIC_KEY', env)).toBe(publicKey.trim())
  })

  it('accepte un PEM sur plusieurs lignes', () => {
    expect(readPemFromEnv('JWT_PUBLIC_KEY', { JWT_PUBLIC_KEY: publicKey })).toBe(publicKey.trim())
  })

  it.each([[undefined], [''], [' '.repeat(3)]])(
    'refuse une variable absente ou vide (%j)',
    (value) => {
      expect(() => readPemFromEnv('JWT_PUBLIC_KEY', { JWT_PUBLIC_KEY: value })).toThrow(
        /JWT_PUBLIC_KEY manquante/,
      )
    },
  )
})

describe('loadPrivateKey et loadPublicKey', () => {
  it('chargent une paire RSA de 2048 bits', () => {
    expect(loadPrivateKey(privateKey).type).toBe('private')
    expect(loadPublicKey(publicKey).type).toBe('public')
  })

  it('refusent une clé RSA trop courte', () => {
    const weak = generateTestKeys(1024)

    expect(() => loadPrivateKey(weak.privateKey)).toThrow(/2048 bits/)
    expect(() => loadPublicKey(weak.publicKey)).toThrow(/2048 bits/)
  })

  it("refusent une clé qui n'est pas RSA", () => {
    const ec = generateKeyPairSync('ec', {
      namedCurve: 'P-256',
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    })

    expect(() => loadPrivateKey(ec.privateKey)).toThrow(/RSA/)
    expect(() => loadPublicKey(ec.publicKey)).toThrow(/RSA/)
  })

  it('loadPublicKey refuse une clé privée', () => {
    expect(() => loadPublicKey(privateKey)).toThrow(/clé privée reçue/)
  })

  it('loadPrivateKey refuse une clé publique', () => {
    expect(() => loadPrivateKey(publicKey)).toThrow()
  })
})

describe('readPemsFromEnv', () => {
  it('lit plusieurs clés séparées par des virgules', () => {
    const other = generateTestKeys().publicKey
    const value = [publicKey, other].map((pem) => Buffer.from(pem).toString('base64')).join(', ')

    expect(readPemsFromEnv('JWT_PUBLIC_KEY', { JWT_PUBLIC_KEY: value })).toEqual([
      publicKey.trim(),
      other.trim(),
    ])
  })

  it('refuse une variable vide', () => {
    expect(() => readPemsFromEnv('JWT_PUBLIC_KEY', { JWT_PUBLIC_KEY: ' , ' })).toThrow(
      /JWT_PUBLIC_KEY manquante/,
    )
  })
})

describe('keyId', () => {
  it("donne le même identifiant aux deux clés d'une paire", () => {
    expect(keyId(loadPrivateKey(privateKey))).toBe(keyId(loadPublicKey(publicKey)))
  })

  it('donne un identifiant différent à une autre paire', () => {
    expect(keyId(loadPublicKey(generateTestKeys().publicKey))).not.toBe(
      keyId(loadPublicKey(publicKey)),
    )
  })

  it("calcule l'empreinte RFC 7638 (exemple de la section 3.1)", () => {
    // Clé de l'exemple de la RFC 7638 : son empreinte y est donnée.
    const n =
      '0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw'
    const key = createPublicKey({ format: 'jwk', key: { e: 'AQAB', kty: 'RSA', n } })

    expect(keyId(key)).toBe('NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs')
  })
})
