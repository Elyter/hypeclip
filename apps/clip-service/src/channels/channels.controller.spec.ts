import { WATCHED_CHANNELS_MAX, type WatchedChannel } from '@hypeclip/contracts'
import { TwitchApiError } from '@hypeclip/twitch'
import { RpcException } from '@nestjs/microservices'
import { describe, expect, it, vi } from 'vitest'

import type { ChannelStore, NewChannel } from './channel-store'
import type { LiveChannels } from './live-channels'

import { ChannelsController, type TwitchUsers } from './channels.controller'

const ADDED_AT = '2026-12-07T09:30:00.000Z'
const TWITCH_USER = { displayName: 'Some_Streamer', id: '12345678', login: 'some_streamer' }
const CHANNEL: WatchedChannel = {
  addedAt: ADDED_AT,
  channelId: '12345678',
  channelLogin: 'some_streamer',
  displayName: 'Some_Streamer',
}

/** Store en mémoire, au comportement de PrismaChannelStore. */
class MemoryChannelStore implements ChannelStore {
  readonly channels = new Map<string, WatchedChannel>()

  add(channel: NewChannel) {
    const existing = this.channels.get(channel.channelId)

    if (existing) {
      return Promise.resolve({ channel: existing, created: false })
    }

    const stored = { ...channel, addedAt: ADDED_AT }
    this.channels.set(channel.channelId, stored)

    return Promise.resolve({ channel: stored, created: true })
  }

  count() {
    return Promise.resolve(this.channels.size)
  }

  findByLogin(channelLogin: string) {
    const found = [...this.channels.values()].find((c) => c.channelLogin === channelLogin)

    return Promise.resolve(found ?? null)
  }

  list(take: number) {
    const sorted = [...this.channels.values()].toSorted((a, b) =>
      a.channelLogin.localeCompare(b.channelLogin),
    )

    return Promise.resolve(sorted.slice(0, take))
  }

  remove(channelId: string) {
    return Promise.resolve(this.channels.delete(channelId))
  }
}

function setup({
  channels = [],
  live = [],
  user = TWITCH_USER,
}: {
  channels?: WatchedChannel[]
  live?: string[]
  user?: null | typeof TWITCH_USER
} = {}) {
  const store = new MemoryChannelStore()

  for (const channel of channels) {
    store.channels.set(channel.channelId, channel)
  }

  const areLive = vi.fn((ids: string[]) => Promise.resolve(ids.map((id) => live.includes(id))))
  const liveChannels: LiveChannels = {
    areLive,
  }
  const twitch = {
    getUserByLogin: vi.fn<TwitchUsers['getUserByLogin']>(() => Promise.resolve(user)),
  }
  const controller = new ChannelsController(store, liveChannels, twitch)

  return { areLive, controller, store, twitch }
}

describe('channel.add', () => {
  it('ajoute la chaîne avec l’identifiant et le nom affiché donnés par Twitch', async () => {
    const { controller, store, twitch } = setup()

    await expect(controller.add({ channelLogin: 'some_streamer' })).resolves.toEqual({
      channel: CHANNEL,
      status: 'added',
    })
    expect(twitch.getUserByLogin).toHaveBeenCalledWith('some_streamer')
    expect(store.channels.get('12345678')).toEqual(CHANNEL)
  })

  it('répond already-watched sans appeler Twitch si le login est déjà surveillé', async () => {
    const { controller, twitch } = setup({ channels: [CHANNEL] })

    await expect(controller.add({ channelLogin: 'some_streamer' })).resolves.toEqual({
      channel: CHANNEL,
      status: 'already-watched',
    })
    expect(twitch.getUserByLogin).not.toHaveBeenCalled()
  })

  it('répond already-watched si la chaîne est surveillée sous un ancien login', async () => {
    const renamed = { ...CHANNEL, channelLogin: 'old_login' }
    const { controller } = setup({ channels: [renamed] })

    await expect(controller.add({ channelLogin: 'some_streamer' })).resolves.toEqual({
      channel: renamed,
      status: 'already-watched',
    })
  })

  it('répond not-found si aucun compte Twitch ne porte ce login', async () => {
    const { controller, store } = setup({ user: null })

    await expect(controller.add({ channelLogin: 'nobody_here' })).resolves.toEqual({
      status: 'not-found',
    })
    expect(store.channels.size).toBe(0)
  })

  it('répond limit-reached au-delà de la limite, sans appeler Twitch', async () => {
    const channels = Array.from({ length: WATCHED_CHANNELS_MAX }, (_, index) => ({
      ...CHANNEL,
      channelId: String(index + 1),
      channelLogin: `streamer_${index + 1}`,
    }))
    const { controller, twitch } = setup({ channels })

    await expect(controller.add({ channelLogin: 'some_streamer' })).resolves.toEqual({
      status: 'limit-reached',
    })
    expect(twitch.getUserByLogin).not.toHaveBeenCalled()
  })

  it('refuse un login hors contrat sans appeler Twitch', async () => {
    const { controller, twitch } = setup()

    await expect(controller.add({ channelLogin: 'Some Streamer' })).rejects.toBeInstanceOf(
      RpcException,
    )
    expect(twitch.getUserByLogin).not.toHaveBeenCalled()
  })

  it('remonte une panne de Twitch sans rien enregistrer', async () => {
    const { controller, store, twitch } = setup()
    twitch.getUserByLogin.mockRejectedValue(new TwitchApiError(503, 'Twitch injoignable'))

    await expect(controller.add({ channelLogin: 'some_streamer' })).rejects.toBeInstanceOf(
      TwitchApiError,
    )
    expect(store.channels.size).toBe(0)
  })
})

describe('channel.remove', () => {
  it('retire une chaîne surveillée', async () => {
    const { controller, store } = setup({ channels: [CHANNEL] })

    await expect(controller.remove({ channelId: '12345678' })).resolves.toEqual({ removed: true })
    expect(store.channels.size).toBe(0)
  })

  it('répond removed: false si la chaîne n’était pas surveillée', async () => {
    const { controller } = setup()

    await expect(controller.remove({ channelId: '12345678' })).resolves.toEqual({ removed: false })
  })

  it('refuse un identifiant non numérique', async () => {
    const { controller } = setup()

    await expect(controller.remove({ channelId: 'some_streamer' })).rejects.toBeInstanceOf(
      RpcException,
    )
  })
})

describe('channel.list', () => {
  it('renvoie les chaînes par login, avec leur état live', async () => {
    const other = { ...CHANNEL, channelId: '42', channelLogin: 'another_one', displayName: 'X' }
    const { controller } = setup({ channels: [CHANNEL, other], live: ['12345678'] })

    await expect(controller.list({})).resolves.toEqual({
      channels: [
        { ...other, isLive: false },
        { ...CHANNEL, isLive: true },
      ],
    })
  })

  it('tronque à la limite une liste dépassée par des ajouts simultanés', async () => {
    const channels = Array.from({ length: WATCHED_CHANNELS_MAX + 1 }, (_, index) => ({
      ...CHANNEL,
      channelId: String(index + 1),
      channelLogin: `streamer_${String(index + 1).padStart(3, '0')}`,
    }))
    const { areLive, controller } = setup({ channels })

    const { channels: listed } = await controller.list({})

    expect(listed).toHaveLength(WATCHED_CHANNELS_MAX)
    expect(areLive.mock.calls[0]?.[0]).toHaveLength(WATCHED_CHANNELS_MAX)
  })

  it('renvoie une liste vide', async () => {
    const { areLive, controller } = setup()

    await expect(controller.list({})).resolves.toEqual({ channels: [] })
    expect(areLive).toHaveBeenCalledWith([])
  })

  it('refuse un paramètre inattendu', async () => {
    const { controller } = setup()

    await expect(controller.list({ channelLogin: 'some_streamer' })).rejects.toBeInstanceOf(
      RpcException,
    )
  })
})
