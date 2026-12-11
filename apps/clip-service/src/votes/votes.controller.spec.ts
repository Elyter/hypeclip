import { RpcException } from '@nestjs/microservices'
import { describe, expect, it, vi } from 'vitest'

import type { Clock } from '../clips/clip-creator'
import type { ClipVotes } from './clip-votes'

import { TRENDING_CANDIDATES, TRENDING_WINDOW_MS } from './trending'
import { VotesController } from './votes.controller'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const USER_ID = '019af0c2-6b1e-7c3a-9d4e-0123456789ab'

function clip(clipId: string, hoursAgo: number, score: number) {
  return {
    channelId: '1234',
    channelLogin: 'some_streamer',
    clipId,
    confirmedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
    momentId: '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b',
    score,
    url: `https://clips.twitch.tv/${clipId}`,
  }
}

function setup({
  clips = [clip('Abc', 1, 3)],
  score = 4,
}: { clips?: ReturnType<typeof clip>[]; score?: null | number } = {}) {
  const recentWithScores = vi.fn<ClipVotes['recentWithScores']>(() => Promise.resolve(clips))
  const vote = vi.fn<ClipVotes['vote']>(() => Promise.resolve(score))
  const clock: Clock = { now: () => NOW, sleep: () => Promise.resolve() }
  const controller = new VotesController({ recentWithScores, vote }, clock)

  return { controller, recentWithScores, vote }
}

describe('clip.vote', () => {
  it('enregistre le vote et renvoie la somme des votes', async () => {
    const { controller, vote } = setup()

    await expect(controller.vote({ clipId: 'Abc', userId: USER_ID, value: 1 })).resolves.toEqual({
      score: 4,
    })
    expect(vote).toHaveBeenCalledWith('Abc', USER_ID, 1)
  })

  it('renvoie score: null pour un clip inconnu', async () => {
    const { controller } = setup({ score: null })

    await expect(controller.vote({ clipId: 'Nope', userId: USER_ID, value: -1 })).resolves.toEqual({
      score: null,
    })
  })

  it('refuse un vote de 2 sans rien enregistrer', async () => {
    const { controller, vote } = setup()

    await expect(
      controller.vote({ clipId: 'Abc', userId: USER_ID, value: 2 }),
    ).rejects.toBeInstanceOf(RpcException)
    expect(vote).not.toHaveBeenCalled()
  })
})

describe('clip.trending', () => {
  it('classe les clips des 7 derniers jours', async () => {
    const { controller, recentWithScores } = setup({
      clips: [clip('Old', 48, 8), clip('Fresh', 1, 5)],
    })

    const { clips } = await controller.trending({ limit: 10 })

    expect(clips.map((c) => c.clipId)).toEqual(['Fresh', 'Old'])
    expect(recentWithScores).toHaveBeenCalledWith(
      new Date(NOW.getTime() - TRENDING_WINDOW_MS),
      TRENDING_CANDIDATES,
    )
  })

  it('renvoie au plus `limit` clips', async () => {
    const { controller } = setup({ clips: [clip('A', 1, 3), clip('B', 1, 2)] })

    await expect(controller.trending({ limit: 1 })).resolves.toEqual({ clips: [clip('A', 1, 3)] })
  })

  it('refuse une limite hors contrat', async () => {
    const { controller } = setup()

    await expect(controller.trending({ limit: 0 })).rejects.toBeInstanceOf(RpcException)
  })
})
