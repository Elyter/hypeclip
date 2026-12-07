import jwt from 'jsonwebtoken'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'

import { generateTestKeys, signTestToken, type TestKeys, VIEWER } from '../testing/tokens'
import { TokenVerifier } from './token-verifier'
import { decodePem, InvalidTokenError, keyId, loadPublicKey, verifyAccessToken } from './tokens'

describe('verifyAccessToken', () => {
  let keys: TestKeys
  let otherKeys: TestKeys

  beforeAll(() => {
    keys = generateTestKeys()
    otherKeys = generateTestKeys()
  })

  it('renvoie les claims d’un token valide', () => {
    expect(verifyAccessToken(signTestToken(keys.privateKey), keys.publicKey)).toEqual(VIEWER)
  })

  it.each([
    ['expiré', () => signTestToken(keys.privateKey, VIEWER, { expiresIn: -10 })],
    ['signé par une autre clé', () => signTestToken(otherKeys.privateKey)],
    ['d’un autre émetteur', () => signTestToken(keys.privateKey, VIEWER, { issuer: 'evil' })],
    ['d’une autre audience', () => signTestToken(keys.privateKey, VIEWER, { audience: 'evil' })],
    ['avec un rôle inconnu', () => signTestToken(keys.privateKey, { ...VIEWER, role: 'root' })],
    [
      'dont le sujet n’est pas un uuid',
      () => signTestToken(keys.privateKey, { ...VIEWER, sub: '42' }),
    ],
    [
      'non signé (alg: none)',
      // Token volontairement non signé : la vérification doit le refuser.
      // eslint-disable-next-line sonarjs/insecure-jwt-token
      () => jwt.sign({ role: 'admin' }, null, { algorithm: 'none', subject: VIEWER.sub }),
    ],
    [
      'signé en HS256 avec la clé publique comme secret',
      () =>
        jwt.sign({ role: 'admin' }, keys.publicKeyPem, {
          algorithm: 'HS256',
          audience: 'hypeclip',
          issuer: 'hypeclip-user-service',
          subject: VIEWER.sub,
        }),
    ],
  ])('refuse un token %s', (_case, makeToken) => {
    expect(() => verifyAccessToken(makeToken(), keys.publicKey)).toThrow(InvalidTokenError)
  })
  it('refuse un token sans kid, même bien signé', () => {
    const token = jwt.sign({ role: VIEWER.role }, keys.privateKey, {
      algorithm: 'RS256',
      audience: 'hypeclip',
      issuer: 'hypeclip-user-service',
      subject: VIEWER.sub,
    })

    expect(jwt.decode(token, { complete: true })?.header.kid).toBeUndefined()
    expect(() => verifyAccessToken(token, keys.publicKey)).toThrow('sans kid')
  })

  it('refuse un token dont le kid désigne une autre clé que celle qui l’a signé', () => {
    const token = signTestToken(otherKeys.privateKey, VIEWER, { keyid: keyId(keys.publicKey) })

    expect(() => verifyAccessToken(token, [keys.publicKey])).toThrow(InvalidTokenError)
  })

  it('choisit la clé par kid pendant une rotation : la nouvelle et l’ancienne', () => {
    const publicKeys = [otherKeys.publicKey, keys.publicKey]

    expect(verifyAccessToken(signTestToken(keys.privateKey), publicKeys)).toEqual(VIEWER)
    expect(verifyAccessToken(signTestToken(otherKeys.privateKey), publicKeys)).toEqual(VIEWER)
  })
})

describe('keyId', () => {
  it('est identique pour la clé privée et la clé publique d’une paire', () => {
    const { privateKey, publicKey } = generateTestKeys()

    expect(keyId(privateKey)).toBe(keyId(publicKey))
    expect(keyId(publicKey)).toMatch(/^[\w-]{43}$/)
  })

  it('suit la RFC 7638 : empreinte du JWK canonique { e, kty, n }', () => {
    const { publicKey } = generateTestKeys()
    const { e, n } = publicKey.export({ format: 'jwk' })
    const expected = createHash('sha256')
      .update(`{"e":"${e}","kty":"RSA","n":"${n}"}`)
      .digest('base64url')

    expect(keyId(publicKey)).toBe(expected)
  })
})

describe('TokenVerifier', () => {
  it('refuse tout token sans clé publique', () => {
    const { privateKey } = generateTestKeys()
    const verifier = new TokenVerifier([])

    expect(verifier.enabled).toBe(false)
    expect(() => verifier.verify(signTestToken(privateKey))).toThrow(InvalidTokenError)
  })
})

describe('loadPublicKey', () => {
  it('accepte une clé publique RSA de 2048 bits', () => {
    const { publicKeyPem } = generateTestKeys()

    expect(loadPublicKey(publicKeyPem).asymmetricKeyType).toBe('rsa')
  })

  it('refuse une clé privée', () => {
    const { privateKey } = generateTestKeys()
    const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

    expect(() => loadPublicKey(pem)).toThrow('Clé publique attendue')
  })

  it('refuse une clé RSA de moins de 2048 bits', () => {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 })
    const pem = publicKey.export({ format: 'pem', type: 'spki' }).toString()

    expect(() => loadPublicKey(pem)).toThrow('2048 bits')
  })

  it('refuse une clé qui n’est pas RSA', () => {
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const pem = publicKey.export({ format: 'pem', type: 'spki' }).toString()

    expect(() => loadPublicKey(pem)).toThrow('RSA')
  })
})

describe('decodePem', () => {
  const pem = '-----BEGIN PUBLIC KEY-----\nABC\n-----END PUBLIC KEY-----'

  it('décode un PEM encodé en base64', () => {
    expect(decodePem(Buffer.from(pem).toString('base64'))).toBe(pem)
  })

  it(String.raw`accepte le PEM lui-même, avec des \n écrits en toutes lettres`, () => {
    expect(decodePem(pem.replaceAll('\n', String.raw`\n`))).toBe(pem)
  })
})
