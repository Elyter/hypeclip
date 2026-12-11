import type { Clip } from '@hypeclip/contracts'

import { Injectable } from '@nestjs/common'

import type { ClipPosition } from './clip-cursor'

import { PrismaService } from '../prisma/prisma.service'

/** Jeton d'injection de la lecture du fil. */
export const CLIP_FEED = Symbol('CLIP_FEED')

/** Les clips confirmés, du plus récent au plus ancien : `confirmedAt` puis `clipId` décroissants. */
export interface ClipFeed {
  listConfirmed(query: FeedQuery): Promise<Clip[]>
}

export interface FeedQuery {
  /** Clips confirmés strictement après cette position, dans l'ordre du fil. */
  after?: ClipPosition
  channelLogin?: string
  take: number
}

@Injectable()
export class PrismaClipFeed implements ClipFeed {
  constructor(private readonly prisma: PrismaService) {}

  async listConfirmed({ after, channelLogin, take }: FeedQuery): Promise<Clip[]> {
    const rows = await this.prisma.clip.findMany({
      orderBy: [{ confirmedAt: 'desc' }, { clipId: 'desc' }],
      select: {
        channelId: true,
        channelLogin: true,
        clipId: true,
        confirmedAt: true,
        momentId: true,
        url: true,
      },
      take,
      where: {
        status: 'confirmed',
        ...(channelLogin && { channelLogin }),
        // Même sens que le tri : les clips plus anciens, ou confirmés au même instant avec un
        // clipId plus petit. Sans cela, deux clips du même instant seraient sautés ou répétés.
        // La borne `lte`, redondante avec le OR, sert de borne à l'index : Postgres n'en extrait pas
        // d'un OR, et relirait sinon tous les clips plus récents que le curseur à chaque page.
        ...(after && {
          confirmedAt: { lte: after.confirmedAt },
          OR: [
            { confirmedAt: { lt: after.confirmedAt } },
            { clipId: { lt: after.clipId }, confirmedAt: after.confirmedAt },
          ],
        }),
      },
    })

    return rows.map((row) => {
      if (!row.clipId || !row.confirmedAt || !row.url) {
        throw new Error(`Clip confirmé incomplet pour le moment ${row.momentId}`)
      }

      return {
        channelId: row.channelId,
        channelLogin: row.channelLogin,
        clipId: row.clipId,
        confirmedAt: row.confirmedAt.toISOString(),
        momentId: row.momentId,
        url: row.url,
      }
    })
  }
}
