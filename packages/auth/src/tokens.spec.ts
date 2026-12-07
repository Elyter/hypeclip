import jwt from 'jsonwebtoken'
import { createSecretKey } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { keyId, loadPrivateKey, loadPublicKey } from './keys.js'
import { generateTestKeys } from './test-keys.js'
import {
  ACCESS_TOKEN_TTL_SECONDS,
  type AccessTokenClaims,
  InvalidTokenError,
  JWT_AUDIENCE,
  JWT_ISSUER,
  signAccessToken,
  verifyAccessToken,
} from './tokens.js'

const pems = generateTestKeys()
const privateKey = loadPrivateKey(pems.privateKey)
const publicKey = loadPublicKey(pems.publicKey)
const claims: AccessTokenClaims = { role: 'admin', sub: '019af0c2-6b1e-7c3a-9d4e-0123456789ab' }

const expectInvalid = (token: string) => {
  expect(() => verifyAccessToken(token, publicKey)).toThrow(InvalidTokenError)
}

/** Signe un token RS256 valide, dont un champ est remplacé par le test. */
const signWith = (options: jwt.SignOptions, role = 'admin') =>
  jwt.sign({ role }, privateKey, {
    algorithm: 'RS256',
    audience: JWT_AUDIENCE,
    expiresIn: 60,
    issuer: JWT_ISSUER,
    keyid: keyId(privateKey),
    subject: claims.sub,
    ...options,
  })

describe('signAccessToken puis verifyAccessToken', () => {
  it('font un aller-retour avec la paire de clés', () => {
    expect(verifyAccessToken(signAccessToken(claims, privateKey), publicKey)).toEqual(claims)
  })

  it('signent en RS256 un token de 15 minutes, émis par user-service', () => {
    const token = signAccessToken(claims, privateKey)
    const decoded = jwt.decode(token, { complete: true })
    const payload = decoded?.payload as jwt.JwtPayload

    expect(decoded?.header.alg).toBe('RS256')
    expect(decoded?.header.kid).toBe(keyId(publicKey))
    expect(payload).toMatchObject({ aud: JWT_AUDIENCE, iss: JWT_ISSUER, sub: claims.sub })
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(ACCESS_TOKEN_TTL_SECONDS)
  })

  it('refusent de signer des claims invalides', () => {
    expect(() => signAccessToken({ ...claims, role: 'root' as 'admin' }, privateKey)).toThrow()
  })
})

describe('verifyAccessToken', () => {
  it('choisit la clé du kid parmi plusieurs (rotation)', () => {
    const next = generateTestKeys()
    const token = signAccessToken(claims, loadPrivateKey(next.privateKey))

    expect(verifyAccessToken(token, [publicKey, loadPublicKey(next.publicKey)])).toEqual(claims)
    expectInvalid(token)
  })

  it('refuse un token sans kid', () => {
    expectInvalid(
      jwt.sign({ role: 'admin' }, privateKey, {
        algorithm: 'RS256',
        audience: JWT_AUDIENCE,
        expiresIn: 60,
        issuer: JWT_ISSUER,
        subject: claims.sub,
      }),
    )
  })

  it("refuse un token dont le kid est celui d'une clé connue mais signé par une autre", () => {
    const other = loadPrivateKey(generateTestKeys().privateKey)

    expectInvalid(
      jwt.sign({ role: 'admin' }, other, {
        algorithm: 'RS256',
        audience: JWT_AUDIENCE,
        expiresIn: 60,
        issuer: JWT_ISSUER,
        keyid: keyId(publicKey),
        subject: claims.sub,
      }),
    )
  })

  it('refuse un token signé par une autre clé', () => {
    const other = loadPrivateKey(generateTestKeys().privateKey)

    expectInvalid(signAccessToken(claims, other))
  })

  it('refuse un token expiré', () => {
    expectInvalid(signAccessToken(claims, privateKey, { expiresInSeconds: -1 }))
  })

  it('refuse un token non signé (alg none)', () => {
    expectInvalid(
      // Token non signé fabriqué exprès : le test vérifie qu'il est refusé.
      // eslint-disable-next-line sonarjs/insecure-jwt-token
      jwt.sign({ role: 'admin' }, null, {
        algorithm: 'none',
        audience: JWT_AUDIENCE,
        issuer: JWT_ISSUER,
        keyid: keyId(publicKey),
        subject: claims.sub,
      }),
    )
  })

  it('refuse un token HS256 signé avec la clé publique comme secret', () => {
    const secret = createSecretKey(Buffer.from(pems.publicKey))

    expectInvalid(
      jwt.sign({ role: 'admin' }, secret, {
        algorithm: 'HS256',
        audience: JWT_AUDIENCE,
        issuer: JWT_ISSUER,
        keyid: keyId(publicKey),
        subject: claims.sub,
      }),
    )
  })

  it("refuse un token d'un autre émetteur ou pour une autre audience", () => {
    expectInvalid(signWith({ issuer: 'quelqu-un-d-autre' }))
    expectInvalid(signWith({ audience: 'autre-chose' }))
  })

  it('refuse un token bien signé dont les claims ne respectent pas le contrat', () => {
    expectInvalid(signWith({}, 'root'))
  })

  it("refuse ce qui n'est pas un JWT", () => {
    expectInvalid('pas-un-token')
  })
})
