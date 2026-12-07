import { chatMessageReceivedSchema } from '@hypeclip/contracts'
import { describe, expect, it } from 'vitest'

import { parseIrcLine, toChatMessage } from './irc-message'

const PRIVMSG =
  '@badge-info=;color=#FF0000;id=abc-123;room-id=12345;tmi-sent-ts=1790000000123;user-id=777 ' +
  ':viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #Streamer :LETS GOOOO'

describe('parseIrcLine', () => {
  it('lit les tags, la commande et le texte', () => {
    const message = parseIrcLine(PRIVMSG)

    expect(message?.command).toBe('PRIVMSG')
    expect(message?.params).toEqual(['#Streamer', 'LETS GOOOO'])
    expect(message?.tags).toMatchObject({ id: 'abc-123', 'room-id': '12345', 'user-id': '777' })
  })

  it('lit un PING sans tags ni préfixe', () => {
    expect(parseIrcLine('PING :tmi.twitch.tv')).toEqual({
      command: 'PING',
      params: ['tmi.twitch.tv'],
      tags: {},
    })
  })

  it('lit la réponse de bienvenue', () => {
    expect(parseIrcLine(':tmi.twitch.tv 001 justinfan123 :Welcome, GLHF!')?.command).toBe('001')
  })

  it('décode les caractères échappés des tags', () => {
    const message = parseIrcLine(String.raw`@a=un\sdeux\:trois\\;b= :x PING`)

    expect(message?.tags).toEqual({ a: 'un deux;trois\\', b: '' })
  })

  it('garde un texte qui contient des deux-points', () => {
    expect(parseIrcLine(':a!a@a PRIVMSG #c :salut : ça va ?')?.params).toEqual([
      '#c',
      'salut : ça va ?',
    ])
  })

  it.each(['', ' '.repeat(3), '@seulement-des-tags', ':seulement-un-prefixe'])(
    'ignore la ligne vide ou incomplète %j',
    (line) => {
      expect(parseIrcLine(line)).toBeUndefined()
    },
  )
})

describe('toChatMessage', () => {
  it('produit un message conforme au contrat', () => {
    const chat = toChatMessage(parseIrcLine(PRIVMSG)!)

    expect(chat).toEqual({
      authorId: '777',
      channelId: '12345',
      channelLogin: 'streamer',
      messageId: 'abc-123',
      sentAt: '2026-09-21T14:13:20.123Z',
      text: 'LETS GOOOO',
    })
    expect(() => chatMessageReceivedSchema.parse(chat)).not.toThrow()
  })

  it("retire l'enveloppe d'un message /me", () => {
    const line = PRIVMSG.replace(':LETS GOOOO', ':\u0001ACTION se tait\u0001')

    expect(toChatMessage(parseIrcLine(line)!)?.text).toBe('se tait')
  })

  it('coupe à 500 caractères, en points de code', () => {
    const line = PRIVMSG.replace('LETS GOOOO', '🔥'.repeat(600))
    const chat = toChatMessage(parseIrcLine(line)!)

    expect([...(chat?.text ?? '')]).toHaveLength(500)
    expect(() => chatMessageReceivedSchema.parse(chat)).not.toThrow()
  })

  it.each([
    ['sans identifiant de message', PRIVMSG.replace('id=abc-123;', '')],
    ['sans identifiant de chaîne', PRIVMSG.replace('room-id=12345;', '')],
    ['sans auteur', PRIVMSG.replace(';user-id=777', '')],
    ['sans date', PRIVMSG.replace('tmi-sent-ts=1790000000123;', '')],
    ['avec une date vide', PRIVMSG.replace('tmi-sent-ts=1790000000123', 'tmi-sent-ts=')],
    ['avec une date à zéro', PRIVMSG.replace('tmi-sent-ts=1790000000123', 'tmi-sent-ts=0')],
    ['avec une date illisible', PRIVMSG.replace('tmi-sent-ts=1790000000123', 'tmi-sent-ts=hier')],
    ['dans un message privé', PRIVMSG.replace('#Streamer', 'moi')],
    ['pour une autre commande', PRIVMSG.replace('PRIVMSG', 'USERNOTICE')],
  ])('ignore un message %s', (_label, line) => {
    expect(toChatMessage(parseIrcLine(line)!)).toBeUndefined()
  })
})
