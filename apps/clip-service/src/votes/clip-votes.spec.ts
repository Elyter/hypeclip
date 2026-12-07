import { describe, expect, it, vi } from 'vitest'

import type { PrismaService } from '../prisma/prisma.service'

import { PrismaClipVotes } from './clip-votes'

const USER_ID = '019af0c2-6b1e-7c3a-9d4e-0123456789ab'
const ROW = {
  channelId: '1234',
  channelLogin: 'some_streamer',
  clipId: 'Abc',
  confirmedAt: new Date('2026-12-07T12:00:00.000Z'),
  momentId: '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b',
  url: 'https://clips.twitch.tv/Abc',
}

function setup({
  found = true,
  rows = [ROW],
  sum = 3,
}: { found?: boolean; rows?: (typeof ROW)[]; sum?: null | number } = {}) {
  const clip = {
    findFirst: vi.fn(() => Promise.resolve(found ? { clipId: 'Abc' } : null)),
    findMany: vi.fn(() => Promise.resolve(rows)),
  }
  const clipVote = {
    aggregate: vi.fn(() => Promise.resolve({ _sum: { value: sum } })),
    groupBy: vi.fn(() => Promise.resolve([{ _sum: { value: sum }, clipId: 'Abc' }])),
    upsert: vi.fn(() => Promise.resolve({})),
  }
  const votes = new PrismaClipVotes({ clip, clipVote } as unknown as PrismaService)

  return { clip, clipVote, votes }
}

describe('PrismaClipVotes.vote', () => {
  it('crée ou remplace le vote de l’utilisateur, puis renvoie la somme', async () => {
    const { clip, clipVote, votes } = setup()

    await expect(votes.vote('Abc', USER_ID, -1)).resolves.toBe(3)
    expect(clip.findFirst).toHaveBeenCalledWith({
      select: { clipId: true },
      where: { clipId: 'Abc', status: 'confirmed' },
    })
    expect(clipVote.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { clipId: 'Abc', userId: USER_ID, value: -1 },
        where: { clipId_userId: { clipId: 'Abc', userId: USER_ID } },
      }),
    )
  })

  it('ne vote pas sur un clip qui n’est pas confirmé', async () => {
    const { clipVote, votes } = setup({ found: false })

    await expect(votes.vote('Abc', USER_ID, 1)).resolves.toBeNull()
    expect(clipVote.upsert).not.toHaveBeenCalled()
  })
})

describe('PrismaClipVotes.recentWithScores', () => {
  it('ajoute à chaque clip la somme de ses votes, 0 sans vote', async () => {
    const other = { ...ROW, clipId: 'Def', url: 'https://clips.twitch.tv/Def' }
    const { votes } = setup({ rows: [ROW, other] })

    await expect(votes.recentWithScores(new Date(0), 1000)).resolves.toEqual([
      { ...ROW, confirmedAt: '2026-12-07T12:00:00.000Z', score: 3 },
      { ...other, confirmedAt: '2026-12-07T12:00:00.000Z', score: 0 },
    ])
  })

  it('ne lit pas les votes sans clip récent', async () => {
    const { clipVote, votes } = setup({ rows: [] })

    await expect(votes.recentWithScores(new Date(0), 1000)).resolves.toEqual([])
    expect(clipVote.groupBy).not.toHaveBeenCalled()
  })
})
