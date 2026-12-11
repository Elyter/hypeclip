import {
  parseResponse,
  requestSubjects,
  type ResponsePayload,
  WATCHED_CHANNELS_MAX,
} from '@hypeclip/contracts'
import { TwitchClient } from '@hypeclip/twitch'
import { Controller, Inject, Logger } from '@nestjs/common'
import { MessagePattern, Payload } from '@nestjs/microservices'

import { parseRpcRequest } from '../rpc'
import { CHANNEL_STORE, type ChannelStore } from './channel-store'
import { LIVE_CHANNELS, type LiveChannels } from './live-channels'

export type TwitchUsers = Pick<TwitchClient, 'getUserByLogin'>

/**
 * Chaînes surveillées (US3), gérées depuis la page d'administration. Le contrôle du rôle admin
 * est fait par la gateway, seule à appeler ces sujets.
 */
@Controller()
export class ChannelsController {
  private readonly logger = new Logger(ChannelsController.name)

  constructor(
    @Inject(CHANNEL_STORE) private readonly store: ChannelStore,
    @Inject(LIVE_CHANNELS) private readonly live: LiveChannels,
    @Inject(TwitchClient) private readonly twitch: TwitchUsers,
  ) {}

  @MessagePattern(requestSubjects.channelAdd)
  async add(@Payload() data: unknown): Promise<ResponsePayload<'channel.add'>> {
    const { channelLogin } = parseRpcRequest(requestSubjects.channelAdd, data)
    const watched = await this.store.findByLogin(channelLogin)

    if (watched) {
      return parseResponse(requestSubjects.channelAdd, {
        channel: watched,
        status: 'already-watched',
      })
    }

    // Compte puis ajout, sans transaction : deux ajouts simultanés à 499 donnent 501 chaînes. Action
    // d'admin, donc accepté ; `list` le signale dans les logs.
    if ((await this.store.count()) >= WATCHED_CHANNELS_MAX) {
      return parseResponse(requestSubjects.channelAdd, { status: 'limit-reached' })
    }

    // L'identifiant et le nom affiché viennent de Twitch : un login inconnu n'est pas enregistré.
    const user = await this.twitch.getUserByLogin(channelLogin)

    if (!user) {
      return parseResponse(requestSubjects.channelAdd, { status: 'not-found' })
    }

    const { channel, created } = await this.store.add({
      channelId: user.id,
      channelLogin: user.login,
      displayName: user.displayName,
    })

    return parseResponse(requestSubjects.channelAdd, {
      channel,
      status: created ? 'added' : 'already-watched',
    })
  }

  @MessagePattern(requestSubjects.channelList)
  async list(@Payload() data: unknown): Promise<ResponsePayload<'channel.list'>> {
    parseRpcRequest(requestSubjects.channelList, data)
    // Une de plus que la limite, pour voir un dépassement (ajouts simultanés) au lieu de taire la
    // dernière chaîne, qui ne serait alors jamais écoutée.
    const channels = await this.store.list(WATCHED_CHANNELS_MAX + 1)

    if (channels.length > WATCHED_CHANNELS_MAX) {
      this.logger.warn(
        `Plus de ${WATCHED_CHANNELS_MAX} chaînes surveillées : la liste est tronquée`,
      )
      channels.length = WATCHED_CHANNELS_MAX
    }
    const live = await this.live.areLive(channels.map((channel) => channel.channelId))

    return parseResponse(requestSubjects.channelList, {
      channels: channels.map((channel, index) => ({ ...channel, isLive: live[index] ?? false })),
    })
  }

  /** La chaîne n'est plus écoutée au prochain rafraîchissement de cache:channels:watched (60 s). */
  @MessagePattern(requestSubjects.channelRemove)
  async remove(@Payload() data: unknown): Promise<ResponsePayload<'channel.remove'>> {
    const { channelId } = parseRpcRequest(requestSubjects.channelRemove, data)

    return parseResponse(requestSubjects.channelRemove, {
      removed: await this.store.remove(channelId),
    })
  }
}
