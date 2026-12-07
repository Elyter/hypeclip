import { type Clip, clipCursorSchema } from '@hypeclip/contracts'
import { RpcException } from '@nestjs/microservices'
import { describe, expect, it } from 'vitest'

import type { ClipFeed, FeedQuery } from './clip-feed'

import { ClipsController } from './clips.controller'

function clip(n: number, confirmedAt: string, channelLogin = 'streamer_1'): Clip {
  return {
    channelId: channelLogin === 'streamer_1' ? '1' : '2',
    channelLogin,
    clipId: `Clip${String(n).padStart(2, '0')}`,
    confirmedAt,
    momentId: `0190a5b2-7c3d-7e4f-8a1b-${String(n).padStart(12, '0')}`,
    url: `https://clips.twitch.tv/Clip${n}`,
  }
}

/** Fil en mémoire, avec la même règle d'ordre et de curseur que PrismaClipFeed. */
function memoryFeed(clips: Clip[]): ClipFeed {
  const key = (c: Clip) => [Date.parse(c.confirmedAt), c.clipId] as const
  const compareDesc = (a: Clip, b: Clip) => {
    const [aTime, aId] = key(a)
    const [bTime, bId] = key(b)

    if (bTime !== aTime) {
      return bTime - aTime
    }

    return Number(aId < bId) - Number(aId > bId)
  }

  return {
    listConfirmed: ({ after, channelLogin, take }: FeedQuery) =>
      Promise.resolve(
        clips
          .filter((c) => !channelLogin || c.channelLogin === channelLogin)
          .filter((c) => {
            if (!after) {
              return true
            }

            const [time, id] = key(c)
            const afterTime = after.confirmedAt.getTime()

            return time < afterTime || (time === afterTime && id < after.clipId)
          })
          .toSorted(compareDesc)
          .slice(0, take),
      ),
  }
}

// Clip02 et Clip03 confirmés au même instant : le curseur doit les départager.
const CLIPS = [
  clip(1, '2026-12-07T10:00:00.000Z'),
  clip(2, '2026-12-07T11:00:00.000Z'),
  clip(3, '2026-12-07T11:00:00.000Z'),
  clip(4, '2026-12-07T12:00:00.000Z', 'streamer_2'),
  clip(5, '2026-12-07T13:00:00.000Z'),
]

describe('ClipsController : clip.list', () => {
  const controller = new ClipsController(memoryFeed(CLIPS))

  it('renvoie les clips du plus récent au plus ancien', async () => {
    const page = await controller.list({ limit: 50 })

    expect(page.clips.map((c) => c.clipId)).toEqual([
      'Clip05',
      'Clip04',
      'Clip03',
      'Clip02',
      'Clip01',
    ])
    expect(page.nextCursor).toBeNull()
  })

  it('parcourt tout le fil page par page, sans sauter ni répéter de clip', async () => {
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0

    do {
      const page = await controller.list({ cursor, limit: 2 })
      seen.push(...page.clips.map((c) => c.clipId))
      cursor = page.nextCursor ?? undefined
      pages += 1
    } while (cursor)

    expect(seen).toEqual(['Clip05', 'Clip04', 'Clip03', 'Clip02', 'Clip01'])
    expect(pages).toBe(3)
  })

  it('n’indique pas de page suivante quand la dernière page est pleine', async () => {
    const first = await controller.list({ limit: 3 })
    const last = await controller.list({ cursor: first.nextCursor ?? undefined, limit: 2 })

    expect(last.clips.map((c) => c.clipId)).toEqual(['Clip02', 'Clip01'])
    expect(last.nextCursor).toBeNull()
  })

  it('filtre le fil sur une chaîne', async () => {
    const page = await controller.list({ channelLogin: 'streamer_2', limit: 10 })

    expect(page.clips.map((c) => c.clipId)).toEqual(['Clip04'])
  })

  it('renvoie une page vide sans curseur pour une chaîne sans clip', async () => {
    await expect(controller.list({ channelLogin: 'nobody', limit: 10 })).resolves.toEqual({
      clips: [],
      nextCursor: null,
    })
  })

  it('produit un curseur conforme au contrat', async () => {
    const { nextCursor } = await controller.list({ limit: 1 })

    expect(clipCursorSchema.safeParse(nextCursor).success).toBe(true)
  })

  it.each([[{ limit: 0 }], [{ limit: 51 }], [{ channelLogin: 'Pas Un Login', limit: 5 }], [{}]])(
    'refuse une requête hors contrat (%o) avec INVALID_REQUEST',
    async (request) => {
      await expect(controller.list(request)).rejects.toMatchObject({
        error: { code: 'INVALID_REQUEST', subject: 'clip.list' },
      })
    },
  )

  it('refuse un curseur illisible avec INVALID_REQUEST', async () => {
    const error = await controller
      .list({ cursor: 'bm9wZQ', limit: 5 })
      .catch((error: unknown) => error)

    expect(error).toBeInstanceOf(RpcException)
    expect((error as RpcException).getError()).toMatchObject({
      code: 'INVALID_REQUEST',
      issues: [{ path: 'cursor' }],
    })
  })
})
