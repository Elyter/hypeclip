import type { ChatMessageReceived } from '@hypeclip/contracts'

export interface IrcMessage {
  command: string
  params: string[]
  tags: Record<string, string>
}

const TAG_ESCAPES: Record<string, string> = {
  ':': ';',
  '\\': '\\',
  n: '\n',
  r: '\r',
  s: ' ',
}

const MAX_TEXT_LENGTH = 500

/** Lit une ligne IRC avec les tags de Twitch : `@a=b;c=d :nick!user@host PRIVMSG #chaine :texte`. */
export function parseIrcLine(line: string): IrcMessage | undefined {
  let rest = line.trim()
  const tags: Record<string, string> = {}

  if (rest.startsWith('@')) {
    const end = rest.indexOf(' ')

    if (end === -1) {
      return undefined
    }

    for (const tag of rest.slice(1, end).split(';')) {
      const equals = tag.indexOf('=')

      if (equals === -1) {
        tags[tag] = ''
      } else {
        tags[tag.slice(0, equals)] = unescapeTag(tag.slice(equals + 1))
      }
    }

    rest = rest.slice(end + 1).trimStart()
  }

  if (rest.startsWith(':')) {
    const end = rest.indexOf(' ')

    if (end === -1) {
      return undefined
    }

    rest = rest.slice(end + 1).trimStart()
  }

  const trailing = rest.indexOf(' :')
  const head = trailing === -1 ? rest : rest.slice(0, trailing)
  const [command, ...params] = head.split(' ').filter(Boolean)

  if (!command) {
    return undefined
  }

  if (trailing !== -1) {
    params.push(rest.slice(trailing + 2))
  }

  return { command, params, tags }
}

/**
 * Un message du chat vu par le contrat. `undefined` si ce n'est pas un message de chat complet
 * (identifiant, auteur ou chaîne manquants). Le texte est coupé à 500 caractères.
 */
export function toChatMessage(message: IrcMessage): ChatMessageReceived | undefined {
  if (message.command !== 'PRIVMSG') {
    return undefined
  }

  const [target, rawText] = message.params
  const { id, 'room-id': channelId, 'tmi-sent-ts': sentTs, 'user-id': authorId } = message.tags
  const timestamp = Number(sentTs)

  if (!target?.startsWith('#') || rawText === undefined || !id || !channelId || !authorId) {
    return undefined
  }

  // Un tag vide donne 0 (1970) : ce n'est pas une date d'envoi.
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return undefined
  }

  const text = [...unwrapAction(rawText)].slice(0, MAX_TEXT_LENGTH).join('')

  return {
    authorId,
    channelId,
    channelLogin: target.slice(1).toLowerCase(),
    messageId: id,
    sentAt: new Date(timestamp).toISOString(),
    text,
  }
}

const ACTION_PREFIX = '\u0001ACTION '
const ACTION_SUFFIX = '\u0001'

function unescapeTag(value: string): string {
  return value.replaceAll(/\\(.?)/g, (_match, char: string) => TAG_ESCAPES[char] ?? char)
}

/** « /me texte » arrive entouré de \u0001ACTION ... \u0001. */
function unwrapAction(text: string): string {
  if (!text.startsWith(ACTION_PREFIX)) {
    return text
  }

  const body = text.slice(ACTION_PREFIX.length)

  return body.endsWith(ACTION_SUFFIX) ? body.slice(0, -ACTION_SUFFIX.length) : body
}
