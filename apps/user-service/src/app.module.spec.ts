import { loadPrivateKey } from '@hypeclip/auth'
import { Test } from '@nestjs/testing'
import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { AppModule } from './app.module'
import { AuthController } from './auth/auth.controller'
import { type UserServiceConfig } from './config'
import { UsersController } from './users/users.controller'

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})

const config: UserServiceConfig = {
  // Le pool Postgres ne se connecte qu'à la première requête : aucune base n'est nécessaire ici.
  databaseUrl: 'postgresql://identity_svc:secret@127.0.0.1:1/hypeclip?schema=identity',
  host: '127.0.0.1',
  jwtPrivateKey: loadPrivateKey(privateKey),
  natsUrl: 'nats://127.0.0.1:4222',
  port: 0,
  twitch: {
    clientId: 'client-id',
    clientSecret: 'client-secret',
    redirectUri: 'http://localhost:3000/auth/twitch/callback',
  },
}

describe('AppModule', () => {
  it('résout les contrôleurs et toutes leurs dépendances', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(config)],
    }).compile()

    expect(moduleRef.get(AuthController)).toBeInstanceOf(AuthController)
    expect(moduleRef.get(UsersController)).toBeInstanceOf(UsersController)
    await moduleRef.close()
  })
})
