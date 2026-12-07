import { loadPrivateKey, loadPublicKey, verifyAccessToken } from '@hypeclip/auth'
import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { type UserServiceConfig } from '../config'
import { TokenService } from './token.service'

describe('TokenService', () => {
  it('émet un token que la gateway vérifie avec la clé publique', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    })
    const config = { jwtPrivateKey: loadPrivateKey(privateKey) } as UserServiceConfig
    const claims = { role: 'viewer', sub: '019af0c2-6b1e-7c3a-9d4e-0123456789ab' } as const

    const token = new TokenService(config).issueAccessToken(claims)

    expect(verifyAccessToken(token, loadPublicKey(publicKey))).toEqual(claims)
  })
})
