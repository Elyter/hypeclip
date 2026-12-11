import type { MomentDetected } from '@hypeclip/contracts'

import { Injectable } from '@nestjs/common'

import type { ClipStore, StoredClip } from './clip-store'

import { PrismaService } from '../prisma/prisma.service'

const SELECTED = {
  channelId: true,
  channelLogin: true,
  clipId: true,
  momentId: true,
  requestedAt: true,
  status: true,
} as const

// `updateMany` plutôt que `update` : la condition sur le statut fait partie de l'écriture, et le
// nombre de lignes modifiées dit si la transition a eu lieu.
@Injectable()
export class PrismaClipStore implements ClipStore {
  constructor(private readonly prisma: PrismaService) {}

  async cancelCreation(momentId: string): Promise<void> {
    await this.prisma.clip.updateMany({
      data: { requestedAt: null },
      where: { clipId: null, momentId, status: 'pending' },
    })
  }

  find(momentId: string): Promise<null | StoredClip> {
    return this.prisma.clip.findUnique({ select: SELECTED, where: { momentId } })
  }

  async markConfirmed(
    momentId: string,
    clipId: string,
    url: string,
    confirmedAt: Date,
  ): Promise<boolean> {
    const { count } = await this.prisma.clip.updateMany({
      data: { clipId, confirmedAt, reason: null, status: 'confirmed', url },
      where: { momentId, OR: [{ clipId: null }, { clipId }], status: 'pending' },
    })

    return count === 1
  }

  async markFailed(
    momentId: string,
    status: 'failed' | 'skipped',
    reason: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.clip.updateMany({
      data: { reason, status },
      where: { momentId, status: 'pending' },
    })

    return count === 1
  }

  async markRequested(momentId: string, clipId: string, requestedAt: Date): Promise<boolean> {
    const { count } = await this.prisma.clip.updateMany({
      data: { clipId, requestedAt },
      where: { clipId: null, momentId, status: 'pending' },
    })

    return count === 1
  }

  async pendingMomentIds(limit: number): Promise<string[]> {
    const rows = await this.prisma.clip.findMany({
      orderBy: { detectedAt: 'asc' },
      select: { momentId: true },
      take: limit,
      where: { status: 'pending' },
    })

    return rows.map((row) => row.momentId)
  }

  async reserveCreation(momentId: string, at: Date): Promise<boolean> {
    const { count } = await this.prisma.clip.updateMany({
      data: { requestedAt: at },
      where: { clipId: null, momentId, requestedAt: null, status: 'pending' },
    })

    return count === 1
  }

  async savePending(moment: MomentDetected): Promise<void> {
    await this.prisma.clip.createMany({
      data: {
        channelId: moment.channelId,
        channelLogin: moment.channelLogin,
        detectedAt: new Date(moment.detectedAt),
        momentId: moment.momentId,
      },
      skipDuplicates: true,
    })
  }
}
