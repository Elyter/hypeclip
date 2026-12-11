import type { WatchedChannel } from '@hypeclip/contracts'

import { Injectable } from '@nestjs/common'

import { PrismaService } from '../prisma/prisma.service'

export const CHANNEL_STORE = Symbol('CHANNEL_STORE')

export interface ChannelStore {
  /** Ajoute la chaîne si son identifiant n'y est pas déjà ; `created` dit si elle a été ajoutée. */
  add(channel: NewChannel): Promise<{ channel: WatchedChannel; created: boolean }>
  count(): Promise<number>
  findByLogin(channelLogin: string): Promise<null | WatchedChannel>
  /** Les chaînes par login. */
  list(take: number): Promise<WatchedChannel[]>
  /** `false` si la chaîne n'était pas surveillée. */
  remove(channelId: string): Promise<boolean>
}

export type NewChannel = Omit<WatchedChannel, 'addedAt'>

interface Row {
  addedAt: Date
  channelId: string
  channelLogin: string
  displayName: string
}

const toChannel = (row: Row): WatchedChannel => ({ ...row, addedAt: row.addedAt.toISOString() })

@Injectable()
export class PrismaChannelStore implements ChannelStore {
  constructor(private readonly prisma: PrismaService) {}

  async add(channel: NewChannel): Promise<{ channel: WatchedChannel; created: boolean }> {
    // skipDuplicates : deux ajouts simultanés de la même chaîne ne lèvent pas d'erreur.
    const { count } = await this.prisma.watchedChannel.createMany({
      data: [channel],
      skipDuplicates: true,
    })
    const row = await this.prisma.watchedChannel.findUnique({
      where: { channelId: channel.channelId },
    })

    // Ni insérée ni présente : le login est déjà pris par une autre chaîne (compte Twitch renommé).
    if (!row) {
      throw new Error('Login déjà utilisé par une autre chaîne surveillée')
    }

    return { channel: toChannel(row), created: count === 1 }
  }

  count(): Promise<number> {
    return this.prisma.watchedChannel.count()
  }

  async findByLogin(channelLogin: string): Promise<null | WatchedChannel> {
    const row = await this.prisma.watchedChannel.findUnique({ where: { channelLogin } })

    return row ? toChannel(row) : null
  }

  async list(take: number): Promise<WatchedChannel[]> {
    const rows = await this.prisma.watchedChannel.findMany({
      orderBy: { channelLogin: 'asc' },
      take,
    })

    return rows.map((row) => toChannel(row))
  }

  async remove(channelId: string): Promise<boolean> {
    const { count } = await this.prisma.watchedChannel.deleteMany({ where: { channelId } })

    return count > 0
  }
}
