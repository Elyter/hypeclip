import { type AccessTokenClaims, signAccessToken } from '@hypeclip/auth'
// Outils de test : une paire de clés générée à la volée et des tokens signés comme par user-service.
// Exclu du build.
import { generateKeyPairSync, type KeyObject } from 'node:crypto'

export interface TestKeys {
  privateKey: KeyObject
  publicKey: KeyObject
  /** La clé publique telle que `pnpm jwt:keys` l'écrit dans JWT_PUBLIC_KEY : PEM en base64. */
  publicKeyEnv: string
}

export function generateTestKeys(): TestKeys {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = publicKey.export({ format: 'pem', type: 'spki' }).toString()

  return { privateKey, publicKey, publicKeyEnv: Buffer.from(pem).toString('base64') }
}

export const VIEWER: AccessTokenClaims = {
  role: 'viewer',
  sub: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
}

export function signTestToken(privateKey: KeyObject, claims: AccessTokenClaims = VIEWER): string {
  return signAccessToken(claims, privateKey)
}
