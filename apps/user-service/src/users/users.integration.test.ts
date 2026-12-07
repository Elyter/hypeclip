import { type User } from '@hypeclip/contracts'
import { type INestMicroservice } from '@nestjs/common'
import { type ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices'
import { Test } from '@nestjs/testing'
import { firstValueFrom } from 'rxjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { natsOptions } from '../nats'
import { UsersController } from './users.controller'
import { UsersService } from './users.service'

// Test d'intégration : il demande un NATS lancé (`docker compose up -d --wait nats`).
const NATS_URL = process.env.NATS_URL ?? 'nats://127.0.0.1:4222'
const REPLICAS = 2
const REQUESTS = 40

const user: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}

describe('user-service sur NATS, avec plusieurs réplicas', () => {
  const handled = Array.from({ length: REPLICAS }, () => 0)
  const replicas: INestMicroservice[] = []
  let client: ClientProxy

  beforeAll(async () => {
    // Chaque réplica a ses propres instances, comme deux conteneurs : seul NATS est partagé.
    for (let index = 0; index < REPLICAS; index++) {
      const findById = (id: string) => {
        handled[index] = (handled[index] ?? 0) + 1

        return Promise.resolve(id === user.id ? user : null)
      }
      const moduleRef = await Test.createTestingModule({
        controllers: [UsersController],
        providers: [{ provide: UsersService, useValue: { findById } }],
      }).compile()
      const replica = moduleRef.createNestMicroservice({ ...natsOptions(NATS_URL), logger: false })

      await replica.listen()
      replicas.push(replica)
    }

    client = ClientProxyFactory.create({
      options: { servers: [NATS_URL] },
      transport: Transport.NATS,
    })
    await client.connect()
  })

  afterAll(async () => {
    await client?.close()
    await Promise.all(replicas.map((replica) => replica.close()))
  })

  it('traite chaque requête une seule fois, réparties entre les réplicas', async () => {
    handled.fill(0)

    const responses = await Promise.all(
      Array.from({ length: REQUESTS }, () =>
        firstValueFrom(client.send<unknown>('user.get', { userId: user.id })),
      ),
    )

    expect(responses).toEqual(Array.from({ length: REQUESTS }, () => ({ user })))
    expect(handled.reduce((sum, count) => sum + count, 0)).toBe(REQUESTS)
    // Groupe de file : NATS répartit au hasard, 40 requêtes atteignent les deux réplicas.
    expect(handled.every((count) => count > 0)).toBe(true)
  })

  it('renvoie null pour un compte inconnu', async () => {
    await expect(
      firstValueFrom(
        client.send<unknown>('user.get', { userId: '019af0c2-0000-7000-8000-000000000000' }),
      ),
    ).resolves.toEqual({ user: null })
  })

  it("renvoie une erreur INVALID_REQUEST à l'appelant pour une requête hors contrat", async () => {
    await expect(
      firstValueFrom(client.send<unknown>('user.get', { userId: 42 })),
    ).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      subject: 'user.get',
    })
  })
})
