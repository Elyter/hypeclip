import type { Clip } from '@hypeclip/contracts'

import { Injectable } from '@nestjs/common'

import { CONFIRMED_CLIP_SELECT, toConfirmedClip } from '../clips/clip-feed'
import { PrismaService } from '../prisma/prisma.service'

export const CLIP_VOTES = Symbol('CLIP_VOTES')

export interface ClipVotes {
  /** Les clips confirmés depuis `since`, les plus récents d'abord, avec la somme de leurs votes. */
  recentWithScores(since: Date, take: number): Promise<(Clip & { score: number })[]>
  /** Enregistre ou remplace le vote ; renvoie la somme des votes, `null` si le clip n'est pas confirmé. */
  vote(clipId: string, userId: string, value: -1 | 1): Promise<null | number>
}

@Injectable()
export class PrismaClipVotes implements ClipVotes {
  constructor(private readonly prisma: PrismaService) {}

  async recentWithScores(since: Date, take: number): Promise<(Clip & { score: number })[]> {
    const rows = await this.prisma.clip.findMany({
      orderBy: [{ confirmedAt: 'desc' }, { clipId: 'desc' }],
      select: CONFIRMED_CLIP_SELECT,
      take,
      where: { confirmedAt: { gte: since }, status: 'confirmed' },
    })
    const clips = rows.map((row) => toConfirmedClip(row))

    if (clips.length === 0) {
      return []
    }

    const sums = await this.prisma.clipVote.groupBy({
      _sum: { value: true },
      by: ['clipId'],
      where: { clipId: { in: clips.map((clip) => clip.clipId) } },
    })
    const scores = new Map(sums.map((sum) => [sum.clipId, sum._sum.value ?? 0]))

    return clips.map((clip) => ({ ...clip, score: scores.get(clip.clipId) ?? 0 }))
  }

  async vote(clipId: string, userId: string, value: -1 | 1): Promise<null | number> {
    const clip = await this.prisma.clip.findFirst({
      select: { clipId: true },
      where: { clipId, status: 'confirmed' },
    })

    if (!clip) {
      return null
    }

    await this.prisma.clipVote.upsert({
      create: { clipId, userId, value },
      update: { value, votedAt: new Date() },
      where: { clipId_userId: { clipId, userId } },
    })

    const { _sum } = await this.prisma.clipVote.aggregate({
      _sum: { value: true },
      where: { clipId },
    })

    return _sum.value ?? 0
  }
}
