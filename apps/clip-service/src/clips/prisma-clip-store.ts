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

@Injectable()
export class PrismaClipStore implements ClipStore {
  constructor(private readonly prisma: PrismaService) {}

  find(momentId: string): Promise<null | StoredClip> {
    return this.prisma.clip.findUnique({ select: SELECTED, where: { momentId } })
  }

  async markConfirmed(momentId: string, url: string, confirmedAt: Date): Promise<void> {
    await this.prisma.clip.update({
      data: { confirmedAt, reason: null, status: 'confirmed', url },
      where: { momentId },
    })
  }

  async markFailed(momentId: string, status: 'failed' | 'skipped', reason: string): Promise<void> {
    await this.prisma.clip.update({ data: { reason, status }, where: { momentId } })
  }

  async markRequested(momentId: string, clipId: string, requestedAt: Date): Promise<void> {
    await this.prisma.clip.update({ data: { clipId, requestedAt }, where: { momentId } })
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
