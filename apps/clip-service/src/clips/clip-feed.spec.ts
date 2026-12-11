import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../prisma/prisma.service'

import { PrismaClipFeed } from './clip-feed'

const ROW = {
  channelId: '1234',
  channelLogin: 'streamer_1',
  clipId: 'Abc',
  confirmedAt: new Date('2026-12-07T12:00:00.000Z'),
  momentId: '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b',
  url: 'https://clips.twitch.tv/Abc',
}

function setup(rows: unknown[] = [ROW]) {
  const findMany = vi.fn(() => Promise.resolve(rows))
  const feed = new PrismaClipFeed({ clip: { findMany } } as unknown as PrismaService)

  return { feed, findMany }
}

describe('PrismaClipFeed', () => {
  it('lit les clips confirmés du plus récent au plus ancien', async () => {
    const { feed, findMany } = setup()

    await expect(feed.listConfirmed({ take: 21 })).resolves.toEqual([
      { ...ROW, confirmedAt: '2026-12-07T12:00:00.000Z' },
    ])
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ confirmedAt: 'desc' }, { clipId: 'desc' }],
        take: 21,
        where: { status: 'confirmed' },
      }),
    )
  })

  it('reprend après le curseur dans le même ordre, filtré sur la chaîne', async () => {
    const { feed, findMany } = setup()
    const confirmedAt = new Date('2026-12-07T11:00:00.000Z')

    await feed.listConfirmed({
      after: { clipId: 'Clip03', confirmedAt },
      channelLogin: 'streamer_1',
      take: 3,
    })

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          channelLogin: 'streamer_1',
          // Borne de l'index, en plus du OR qui départage les clips du même instant.
          confirmedAt: { lte: confirmedAt },
          OR: [{ confirmedAt: { lt: confirmedAt } }, { clipId: { lt: 'Clip03' }, confirmedAt }],
          status: 'confirmed',
        },
      }),
    )
  })

  it('refuse un clip confirmé sans url', async () => {
    const { feed } = setup([{ ...ROW, url: null }])

    await expect(feed.listConfirmed({ take: 1 })).rejects.toThrow(/incomplet/)
  })
})
