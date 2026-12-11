import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../prisma/prisma.service'

import { PrismaChannelStore } from './channel-store'

const ROW = {
  addedAt: new Date('2026-12-07T09:30:00.000Z'),
  channelId: '12345678',
  channelLogin: 'some_streamer',
  displayName: 'Some_Streamer',
}
const CHANNEL = { ...ROW, addedAt: '2026-12-07T09:30:00.000Z' }
const NEW_CHANNEL = { channelId: '12345678', channelLogin: 'some_streamer', displayName: 'X' }

function setup({ inserted = 1, row = ROW }: { inserted?: number; row?: null | typeof ROW } = {}) {
  const watchedChannel = {
    count: vi.fn(() => Promise.resolve(3)),
    createMany: vi.fn(() => Promise.resolve({ count: inserted })),
    deleteMany: vi.fn(() => Promise.resolve({ count: inserted })),
    findMany: vi.fn(() => Promise.resolve([ROW])),
    findUnique: vi.fn(() => Promise.resolve(row)),
  }
  const store = new PrismaChannelStore({ watchedChannel } as unknown as PrismaService)

  return { store, watchedChannel }
}

describe('PrismaChannelStore', () => {
  it('ajoute une chaîne absente', async () => {
    const { store, watchedChannel } = setup()

    await expect(store.add(NEW_CHANNEL)).resolves.toEqual({ channel: CHANNEL, created: true })
    expect(watchedChannel.createMany).toHaveBeenCalledWith({
      data: [NEW_CHANNEL],
      skipDuplicates: true,
    })
  })

  it('renvoie la chaîne déjà enregistrée sans la modifier', async () => {
    const { store } = setup({ inserted: 0 })

    await expect(store.add(NEW_CHANNEL)).resolves.toEqual({ channel: CHANNEL, created: false })
  })

  it('lève une erreur si le login est pris par une autre chaîne', async () => {
    const { store } = setup({ inserted: 0, row: null })

    await expect(store.add(NEW_CHANNEL)).rejects.toThrow('Login déjà utilisé')
  })

  it('liste les chaînes par login', async () => {
    const { store, watchedChannel } = setup()

    await expect(store.list(500)).resolves.toEqual([CHANNEL])
    expect(watchedChannel.findMany).toHaveBeenCalledWith({
      orderBy: { channelLogin: 'asc' },
      take: 500,
    })
  })

  it('dit si une chaîne a été retirée', async () => {
    await expect(setup().store.remove('12345678')).resolves.toBe(true)
    await expect(setup({ inserted: 0 }).store.remove('12345678')).resolves.toBe(false)
  })

  it('trouve une chaîne par login', async () => {
    await expect(setup().store.findByLogin('some_streamer')).resolves.toEqual(CHANNEL)
    await expect(setup({ row: null }).store.findByLogin('nobody')).resolves.toBeNull()
  })
})
