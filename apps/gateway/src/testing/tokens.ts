import jwt from 'jsonwebtoken'
// Outils de test : clés et tokens signés comme le fera user-service. Exclu du build.
import { generateKeyPairSync, type KeyObject } from 'node:crypto'

import { type AccessTokenClaims, JWT_AUDIENCE, JWT_ISSUER, keyId } from '../auth/tokens'

export interface TestKeys {
  privateKey: KeyObject
  publicKey: KeyObject
  publicKeyPem: string
}

export function generateTestKeys(): TestKeys {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })

  return {
    privateKey,
    publicKey,
    publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
  }
}

export const VIEWER: AccessTokenClaims = {
  role: 'viewer',
  sub: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
}

/** Un access token signé comme par user-service (RS256, avec `kid`), modifiable pour fabriquer des tokens invalides. */
export function signTestToken(
  privateKey: KeyObject,
  claims: Record<string, unknown> = VIEWER,
  options: jwt.SignOptions = {},
): string {
  const { sub, ...payload } = claims

  return jwt.sign(payload, privateKey, {
    algorithm: 'RS256',
    audience: JWT_AUDIENCE,
    expiresIn: 15 * 60,
    issuer: JWT_ISSUER,
    keyid: keyId(privateKey),
    subject: typeof sub === 'string' ? sub : undefined,
    ...options,
  })
}
