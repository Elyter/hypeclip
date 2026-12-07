import type { ChatMessageReceived } from '@hypeclip/contracts'

import { Logger } from '@nestjs/common'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { ChatSocket } from './twitch-chat-listener'

import { TwitchChatListener } from './twitch-chat-listener'

class FakeSocket implements ChatSocket {
  closed = false
  readonly sent: string[] = []
  private readonly listeners = new Map<string, ((event: { data?: unknown }) => void)[]>()

  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  close(): void {
    this.closed = true
    this.emit('close')
  }

  emit(type: string, event: { data?: unknown } = {}): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  /** Une ligne reçue de Twitch. */
  receive(...lines: string[]): void {
    this.emit('message', { data: lines.join('\r\n') + '\r\n' })
  }

  send(data: string): void {
    this.sent.push(data)
  }

  welcome(): void {
    this.emit('open')
    this.receive(':tmi.twitch.tv 001 justinfan1 :Welcome, GLHF!')
  }
}

function message(login: string, roomId: string, id: string, text = 'POG'): string {
  return (
    `@id=${id};room-id=${roomId};tmi-sent-ts=1790000000000;user-id=9 ` +
    `:u!u@u.tmi.twitch.tv PRIVMSG #${login} :${text}`
  )
}

function setup(options: { idleTimeoutMs?: number; joinIntervalMs?: number } = {}) {
  const sockets: FakeSocket[] = []
  const published: ChatMessageReceived[] = []
  const listener = new TwitchChatListener({
    idleTimeoutMs: options.idleTimeoutMs ?? 60_000,
    joinIntervalMs: options.joinIntervalMs ?? 10,
    publish: (chat) => {
      published.push(chat)
    },
    reconnectMaxMs: 400,
    reconnectMinMs: 100,
    socketFactory: () => {
      const socket = new FakeSocket()

      sockets.push(socket)

      return socket
    },
  })

  return { listener, published, sockets }
}

const joins = (socket: FakeSocket) => socket.sent.filter((line) => line.startsWith('JOIN'))

describe('TwitchChatListener', () => {
  beforeAll(() => {
    Logger.overrideLogger(false)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('se connecte en anonyme avec les tags, puis rejoint la chaîne', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.welcome()
    await vi.advanceTimersByTimeAsync(50)

    expect(sockets[0]!.sent.slice(0, 3)).toEqual([
      'CAP REQ :twitch.tv/tags',
      'PASS SCHMOOPIIE',
      expect.stringMatching(/^NICK justinfan\d+$/),
    ])
    expect(joins(sockets[0]!)).toEqual(['JOIN #alpha'])
    await listener.stop('1')
  })

  it('espace les JOIN pour respecter la limite de Twitch', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup({ joinIntervalMs: 600 })

    for (const [index, login] of ['a', 'b', 'c'].entries()) {
      listener.start({ id: String(index), login })
    }

    sockets[0]!.welcome()
    expect(joins(sockets[0]!)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(600)
    expect(joins(sockets[0]!)).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(600)
    expect(joins(sockets[0]!)).toHaveLength(3)

    for (const id of ['0', '1', '2']) {
      await listener.stop(id)
    }
  })

  it('une seule connexion pour plusieurs chaînes, avec un JOIN pour une chaîne ajoutée plus tard', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.welcome()
    await vi.advanceTimersByTimeAsync(50)
    listener.start({ id: '2', login: 'beta' })
    await vi.advanceTimersByTimeAsync(50)

    expect(sockets).toHaveLength(1)
    expect(joins(sockets[0]!)).toEqual(['JOIN #alpha', 'JOIN #beta'])
    await listener.stop('1')
    await listener.stop('2')
  })

  it('publie les messages des chaînes écoutées et ignore les autres', async () => {
    vi.useFakeTimers()

    const { listener, published, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.welcome()
    sockets[0]!.receive(
      message('alpha', '1', 'm-1'),
      message('beta', '2', 'm-2'),
      // Même login, autre identifiant de chaîne : le login a changé de titulaire.
      message('alpha', '99', 'm-3'),
    )

    expect(published.map((chat) => chat.messageId)).toEqual(['m-1'])
    expect(published[0]).toMatchObject({ channelId: '1', channelLogin: 'alpha' })
    await listener.stop('1')
  })

  it('ne publie plus une chaîne arrêtée, et quitte son canal', async () => {
    vi.useFakeTimers()

    const { listener, published, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    listener.start({ id: '2', login: 'beta' })
    sockets[0]!.welcome()
    await vi.advanceTimersByTimeAsync(50)
    await listener.stop('1')
    sockets[0]!.receive(message('alpha', '1', 'm-1'), message('beta', '2', 'm-2'))

    expect(sockets[0]!.sent).toContain('PART #alpha')
    expect(published.map((chat) => chat.messageId)).toEqual(['m-2'])
    await listener.stop('2')
  })

  it('ferme la connexion quand plus aucune chaîne ne reste', async () => {
    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    await listener.stop('1')

    expect(sockets[0]!.closed).toBe(true)
  })

  it('répond au PING de Twitch', () => {
    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.receive('PING :tmi.twitch.tv')

    expect(sockets[0]!.sent).toContain('PONG :tmi.twitch.tv')
  })

  it('se reconnecte après une coupure et rejoint de nouveau les chaînes', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    listener.start({ id: '2', login: 'beta' })
    sockets[0]!.welcome()
    await vi.advanceTimersByTimeAsync(50)
    sockets[0]!.emit('close')
    expect(sockets).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(100)
    expect(sockets).toHaveLength(2)
    sockets[1]!.welcome()
    await vi.advanceTimersByTimeAsync(50)

    expect(joins(sockets[1]!)).toEqual(['JOIN #alpha', 'JOIN #beta'])
    await listener.stop('1')
    await listener.stop('2')
  })

  it("attend de plus en plus longtemps entre les tentatives, jusqu'à un plafond", async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })

    // Chaque tentative échoue avant le 001 : 100, 200, 400, 400 ms.
    for (const delay of [100, 200, 400, 400]) {
      const count = sockets.length

      sockets.at(-1)!.emit('close')
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(sockets).toHaveLength(count)
      await vi.advanceTimersByTimeAsync(1)
      expect(sockets).toHaveLength(count + 1)
    }

    await listener.stop('1')
  })

  it('repart tout de suite quand Twitch demande de se reconnecter (RECONNECT)', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.welcome()
    sockets[0]!.receive(':tmi.twitch.tv RECONNECT')
    await vi.advanceTimersByTimeAsync(100)

    expect(sockets).toHaveLength(2)
    await listener.stop('1')
  })

  it('ne se reconnecte pas quand la chaîne a été arrêtée pendant la coupure', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.emit('close')
    await listener.stop('1')
    await vi.advanceTimersByTimeAsync(1000)

    expect(sockets).toHaveLength(1)
  })

  it('ne se connecte pas deux fois si une chaîne est ajoutée pendant la reconnexion', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.emit('close')
    listener.start({ id: '2', login: 'beta' })
    await vi.advanceTimersByTimeAsync(1000)

    expect(sockets).toHaveLength(2)
    await listener.stop('1')
    await listener.stop('2')
  })

  it('recroit la connexion morte quand Twitch ne dit plus rien', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.welcome()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(sockets[0]!.closed).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(sockets).toHaveLength(2)
    await listener.stop('1')
  })

  it('rejoint toutes les chaînes après une reconnexion, même si des JOIN étaient en attente', async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup({ joinIntervalMs: 600 })

    for (let index = 0; index < 50; index += 1) {
      listener.start({ id: String(index), login: `chaine${index}` })
    }

    sockets[0]!.welcome()
    // 5 s : une dizaine de JOIN partis, il en reste, avec un minuteur d'espacement en cours.
    await vi.advanceTimersByTimeAsync(5000)
    expect(joins(sockets[0]!).length).toBeLessThan(50)

    sockets[0]!.receive(':tmi.twitch.tv RECONNECT')
    await vi.advanceTimersByTimeAsync(100)
    sockets[1]!.welcome()
    await vi.advanceTimersByTimeAsync(50 * 600)

    expect(joins(sockets[1]!)).toHaveLength(50)

    for (let index = 0; index < 50; index += 1) {
      await listener.stop(String(index))
    }
  })

  it("ne lance pas une connexion de plus quand une chaîne arrive pendant l'attente d'une reconnexion", async () => {
    vi.useFakeTimers()

    const { listener, sockets } = setup()

    listener.start({ id: '1', login: 'alpha' })
    sockets[0]!.emit('close')

    for (let index = 2; index < 6; index += 1) {
      listener.start({ id: String(index), login: `chaine${index}` })
      await vi.advanceTimersByTimeAsync(10)
    }

    // Une seule reconnexion, à l'heure prévue (100 ms), pas une par chaîne ajoutée.
    expect(sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(sockets).toHaveLength(2)
    sockets[1]!.welcome()
    await vi.advanceTimersByTimeAsync(10 * 600)
    expect(joins(sockets[1]!)).toHaveLength(5)

    for (let index = 1; index < 6; index += 1) {
      await listener.stop(String(index))
    }
  })

  describe('failure', () => {
    it('ne dit rien tant que la connexion est récente, puis signale Twitch injoignable', async () => {
      vi.useFakeTimers()

      const { listener, sockets } = setup()

      expect(listener.failure()).toBeUndefined()

      listener.start({ id: '1', login: 'alpha' })
      await vi.advanceTimersByTimeAsync(59_000)
      expect(listener.failure()).toBeUndefined()

      await vi.advanceTimersByTimeAsync(2000)
      expect(listener.failure()?.message).toMatch(/injoignable depuis 6\d s/)

      // La connexion revient : plus d'erreur.
      sockets.at(-1)!.welcome()
      expect(listener.failure()).toBeUndefined()
      await listener.stop('1')
    })

    it('compte depuis la coupure, pas depuis le départ', async () => {
      vi.useFakeTimers()

      const { listener, sockets } = setup({ idleTimeoutMs: 3_600_000 })

      listener.start({ id: '1', login: 'alpha' })
      sockets[0]!.welcome()
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(listener.failure()).toBeUndefined()

      sockets[0]!.emit('close')
      await vi.advanceTimersByTimeAsync(30_000)
      expect(listener.failure()).toBeUndefined()
      await listener.stop('1')
    })

    it("ne dit rien quand plus aucune chaîne n'est attendue", async () => {
      vi.useFakeTimers()

      const { listener } = setup()

      listener.start({ id: '1', login: 'alpha' })
      await listener.stop('1')
      await vi.advanceTimersByTimeAsync(10 * 60_000)

      expect(listener.failure()).toBeUndefined()
    })
  })

  it('survit à une erreur de publication', async () => {
    const sockets: FakeSocket[] = []
    const listener = new TwitchChatListener({
      publish: () => {
        throw new Error('NATS coupé')
      },
      socketFactory: () => {
        const socket = new FakeSocket()

        sockets.push(socket)

        return socket
      },
    })

    listener.start({ id: '1', login: 'alpha' })

    expect(() => {
      sockets[0]!.receive(message('alpha', '1', 'm-1'))
    }).not.toThrow()
    await listener.stop('1')
  })
})
