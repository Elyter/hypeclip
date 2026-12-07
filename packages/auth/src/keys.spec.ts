import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { loadPrivateKey, loadPublicKey, readPemFromEnv } from './keys.js'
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
