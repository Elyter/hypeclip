import { describe, expect, it } from 'vitest'

import { rankTrending, trendWeight } from './trending'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const HOUR = 3_600_000

function clip(clipId: string, hoursAgo: number, score: number) {
  return {
    channelId: '1234',
    channelLogin: 'some_streamer',
    clipId,
    confirmedAt: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
    momentId: '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b',
    score,
    url: `https://clips.twitch.tv/${clipId}`,
  }
}

describe('trendWeight', () => {
  it('baisse quand le clip vieillit, à votes égaux', () => {
    expect(trendWeight(10, 1 * HOUR)).toBeGreaterThan(trendWeight(10, 10 * HOUR))
  })

  it('monte avec les votes, à âge égal', () => {
    expect(trendWeight(10, HOUR)).toBeGreaterThan(trendWeight(3, HOUR))
  })

  it('ne dépasse pas les votes divisés par 2^1.5 pour un clip tout juste confirmé', () => {
    expect(trendWeight(1, 0)).toBeCloseTo(1 / 2 ** 1.5)
    expect(trendWeight(1, -HOUR)).toBeCloseTo(1 / 2 ** 1.5)
  })
})

describe('rankTrending', () => {
  it('place un clip récent devant un clip ancien un peu mieux noté', () => {
    const fresh = clip('Fresh', 1, 5)
    const old = clip('Old', 48, 8)

    expect(rankTrending([old, fresh], NOW, 10).map((c) => c.clipId)).toEqual(['Fresh', 'Old'])
  })

  it('place un clip ancien très bien noté devant un clip récent sans vote', () => {
    const fresh = clip('Fresh', 0, 0)
    const old = clip('Old', 24, 100)

    expect(rankTrending([fresh, old], NOW, 10).map((c) => c.clipId)).toEqual(['Old', 'Fresh'])
  })

  it('départage par la date, le plus récent d’abord, et garde les votes négatifs en bas', () => {
    const clips = [clip('Older', 5, 0), clip('Down', 1, -3), clip('Newer', 2, 0)]

    expect(rankTrending(clips, NOW, 10).map((c) => c.clipId)).toEqual(['Newer', 'Older', 'Down'])
  })

  it('classe les clips mal notés par score, sans que l’âge inverse l’ordre', () => {
    const clips = [clip('Slightly', 1, -1), clip('VeryOld', 146, -20)]

    expect(rankTrending(clips, NOW, 10).map((c) => c.clipId)).toEqual(['Slightly', 'VeryOld'])
  })

  it('renvoie au plus `limit` clips', () => {
    const clips = [clip('A', 1, 3), clip('B', 1, 2), clip('C', 1, 1)]

    expect(rankTrending(clips, NOW, 2).map((c) => c.clipId)).toEqual(['A', 'B'])
  })
})
