import { describe, expect, it, vi } from 'vitest'

import { type User as UserRow } from '../generated/prisma/client'
import { type PrismaService } from '../prisma/prisma.service'
import { toUser, UsersService } from './users.service'

const row: UserRow = {
  createdAt: new Date('2026-12-07T09:30:00.000Z'),
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'streamer',
  twitchId: '1234',
  updatedAt: new Date('2026-12-07T10:00:00.000Z'),
}

const serviceWith = (findUnique: () => Promise<null | UserRow>) => {
  const prisma = { user: { findUnique: vi.fn(findUnique) } }

  return {
    findUnique: prisma.user.findUnique,
    service: new UsersService(prisma as unknown as PrismaService),
  }
}

describe('UsersService.findById', () => {
  it('renvoie le compte au format du contrat', async () => {
    const { findUnique, service } = serviceWith(() => Promise.resolve(row))

    await expect(service.findById(row.id)).resolves.toEqual({
      createdAt: '2026-12-07T09:30:00.000Z',
      displayName: 'Some_Streamer',
      id: row.id,
      login: 'some_streamer',
      role: 'streamer',
      twitchId: '1234',
    })
    expect(findUnique).toHaveBeenCalledWith({ where: { id: row.id } })
  })

  it("renvoie null si le compte n'existe pas", async () => {
    const { service } = serviceWith(() => Promise.resolve(null))

    await expect(service.findById(row.id)).resolves.toBeNull()
  })
})

describe('toUser', () => {
  it('ne transmet pas les champs internes à la table', () => {
    expect(toUser(row)).not.toHaveProperty('updatedAt')
  })

  it('refuse une ligne hors contrat', () => {
    expect(() => toUser({ ...row, login: 'Pas Un Login' })).toThrow()
  })
})
