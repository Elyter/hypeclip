import type { ChatMessageReceived } from '@hypeclip/contracts'

import { Logger } from '@nestjs/common'

import type { ChannelListener } from '../listening/channel-listener'
import type { LiveChannel } from '../listening/lease-store'

import { parseIrcLine, toChatMessage } from './irc-message'

/** Ce que l'écoute utilise d'une WebSocket : le `WebSocket` global de Node convient. */
export interface ChatSocket {
  addEventListener(
    type: 'close' | 'error' | 'message' | 'open',
    listener: (event: { data?: unknown }) => void,
  ): void
  close(): void
  send(data: string): void
}

export type SocketFactory = (url: string) => ChatSocket

export interface TwitchChatListenerOptions {
  /** Silence maximal avant de recroire la connexion morte. Twitch envoie un PING toutes les 5 min. */
  idleTimeoutMs?: number
  /** Délai entre deux JOIN : Twitch limite à 20 JOIN par tranche de 10 s. */
  joinIntervalMs?: number
  publish: (message: ChatMessageReceived) => void
  reconnectMaxMs?: number
  reconnectMinMs?: number
  socketFactory?: SocketFactory
  url?: string
}

const DEFAULT_URL = 'wss://irc-ws.chat.twitch.tv:443'

/**
 * Lit le chat de Twitch par IRC, en lecture seule et sans compte (connexion anonyme `justinfan`).
 * Une seule connexion sert toutes les chaînes de l'instance. Si elle tombe, elle est rouverte et
 * les chaînes rejointes de nouveau ; les messages envoyés pendant la coupure sont perdus.
 */
export class TwitchChatListener implements ChannelListener {
  private attempt = 0
  private idleTimer: NodeJS.Timeout | undefined
  private joinQueue: string[] = []
  private joinTimer: NodeJS.Timeout | undefined
  private readonly logger = new Logger(TwitchChatListener.name)
  private readonly options: Pick<TwitchChatListenerOptions, 'publish'> &
    Required<Omit<TwitchChatListenerOptions, 'publish'>>

  private ready = false
  private reconnectTimer: NodeJS.Timeout | undefined
  private socket: ChatSocket | undefined
  /** login -> identifiant des chaînes à écouter. */
  private readonly wanted = new Map<string, string>()

  constructor(options: TwitchChatListenerOptions) {
    this.options = {
      idleTimeoutMs: 6 * 60_000,
      joinIntervalMs: 600,
      reconnectMaxMs: 30_000,
      reconnectMinMs: 1000,
      socketFactory: defaultSocketFactory,
      url: DEFAULT_URL,
      ...options,
    }
  }

  failure(): Error | undefined {
    return undefined
  }

  start(channel: LiveChannel): void {
    this.wanted.set(channel.login, channel.id)

    if (this.socket === undefined) {
      this.open()
    } else if (this.ready) {
      this.joinQueue.push(channel.login)
      this.pump()
    }
  }

  stop(channelId: string): Promise<void> {
    const login = [...this.wanted].find(([, id]) => id === channelId)?.[0]

    if (login === undefined) {
      return Promise.resolve()
    }

    this.wanted.delete(login)
    this.joinQueue = this.joinQueue.filter((queued) => queued !== login)

    if (this.wanted.size === 0) {
      this.shutdown()
    } else if (this.ready) {
      this.socket?.send(`PART #${login}`)
    }

    return Promise.resolve()
  }

  private handleClose(socket: ChatSocket): void {
    // Un ancien socket qui se ferme après un nouveau n'est plus notre affaire.
    if (this.socket !== socket) {
      return
    }

    this.socket = undefined
    this.ready = false
    this.joinQueue = []
    clearTimeout(this.joinTimer)
    clearTimeout(this.idleTimer)

    if (this.wanted.size === 0) {
      return
    }

    const delay = Math.min(
      this.options.reconnectMaxMs,
      this.options.reconnectMinMs * 2 ** this.attempt,
    )

    this.attempt += 1
    this.logger.warn(`Connexion IRC fermée : nouvelle tentative dans ${delay} ms`)
    this.reconnectTimer = setTimeout(() => {
      if (this.socket === undefined && this.wanted.size > 0) {
        this.open()
      }
    }, delay)
  }

  private handleLine(line: string): void {
    const message = parseIrcLine(line)

    if (!message) {
      return
    }

    switch (message.command) {
      case '001': {
        this.ready = true
        this.attempt = 0
        this.joinQueue = [...this.wanted.keys()]
        this.logger.log(`Connecté au chat Twitch : ${this.joinQueue.length} chaîne(s) à rejoindre`)
        this.pump()
        break
      }

      case 'NOTICE': {
        this.logger.warn(`Twitch : ${message.params.join(' ')}`)
        break
      }

      case 'PING': {
        this.socket?.send(`PONG :${message.params[0] ?? 'tmi.twitch.tv'}`)
        break
      }

      case 'PRIVMSG': {
        this.publish(message)
        break
      }

      case 'RECONNECT': {
        // Twitch redémarre le serveur : on repart tout de suite.
        this.socket?.close()
        break
      }

      default: {
        break
      }
    }
  }

  private open(): void {
    clearTimeout(this.reconnectTimer)

    const socket = this.options.socketFactory(this.options.url)

    this.socket = socket
    this.resetIdle()
    socket.addEventListener('open', () => {
      // Les tags donnent l'identifiant du message, de la chaîne et de l'auteur, et l'heure d'envoi.
      socket.send('CAP REQ :twitch.tv/tags')
      socket.send('PASS SCHMOOPIIE')
      socket.send(`NICK justinfan${Math.floor(10_000 + Math.random() * 80_000)}`)
    })
    socket.addEventListener('message', (event) => {
      this.resetIdle()

      for (const line of String(event.data).split('\r\n')) {
        if (line.length > 0) {
          this.handleLine(line)
        }
      }
    })
    socket.addEventListener('error', () => {
      this.logger.warn('Erreur de la connexion IRC')
    })
    socket.addEventListener('close', () => {
      this.handleClose(socket)
    })
  }

  private publish(message: NonNullable<ReturnType<typeof parseIrcLine>>): void {
    const chat = toChatMessage(message)

    // Le login peut avoir changé de titulaire : on ne publie que pour la chaîne attendue.
    if (!chat || this.wanted.get(chat.channelLogin) !== chat.channelId) {
      return
    }

    try {
      this.options.publish(chat)
    } catch (error) {
      this.logger.error(`Message ${chat.messageId} non publié : ${(error as Error).message}`)
    }
  }

  /** Envoie les JOIN un par un, espacés, pour rester sous la limite de Twitch. */
  private pump(): void {
    if (this.joinTimer !== undefined || !this.ready) {
      return
    }

    const login = this.joinQueue.shift()

    if (login === undefined) {
      return
    }

    if (this.wanted.has(login)) {
      this.socket?.send(`JOIN #${login}`)
    }

    this.joinTimer = setTimeout(() => {
      this.joinTimer = undefined
      this.pump()
    }, this.options.joinIntervalMs)
  }

  private resetIdle(): void {
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.logger.warn('Aucun message IRC reçu depuis trop longtemps : reconnexion')
      this.socket?.close()
    }, this.options.idleTimeoutMs)
  }

  /** Plus aucune chaîne à écouter : on ferme la connexion. */
  private shutdown(): void {
    const socket = this.socket

    this.socket = undefined
    this.ready = false
    this.joinQueue = []
    this.attempt = 0
    clearTimeout(this.joinTimer)
    this.joinTimer = undefined
    clearTimeout(this.idleTimer)
    clearTimeout(this.reconnectTimer)
    socket?.close()
  }
}

function defaultSocketFactory(url: string): ChatSocket {
  return new WebSocket(url)
}
