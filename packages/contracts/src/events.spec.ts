import { describe, expect, it } from 'vitest'

import {
  decodeEvent,
  encodeEvent,
  eventContracts,
  type EventPayload,
  type EventSubject,
  eventSubjects,
  parseEvent,
} from './index.js'

const MOMENT_ID = '3f2a9c10-1111-4222-8333-0123456789ab'
const sorted = (values: string[]) => values.toSorted((a, b) => a.localeCompare(b))
const NOW = '2026-12-07T09:30:00.000Z'

const samples: { [S in EventSubject]: EventPayload<S> } = {
  'channel.live.changed': {
    changedAt: NOW,
    channelId: '1234',
    channelLogin: 'some_streamer',
    isLive: true,
  },
  'chat.message.received': {
    authorId: '42',
    channelId: '1234',
    channelLogin: 'some_streamer',
    messageId: 'm-1',
    sentAt: NOW,
    text: 'PogChamp',
  },
  'clip.confirmed': {
    channelId: '1234',
    channelLogin: 'some_streamer',
    clipId: 'AwkwardClipId',
    confirmedAt: NOW,
    momentId: MOMENT_ID,
    url: 'https://clips.twitch.tv/AwkwardClipId',
  },
  'clip.failed': {
    channelId: '1234',
    failedAt: NOW,
    momentId: MOMENT_ID,
    reason: 'clips désactivés sur la chaîne',
    status: 'skipped',
  },
  'moment.detected': {
    baselineRate: 2.5,
    channelId: '1234',
    channelLogin: 'some_streamer',
    detectedAt: NOW,
    momentId: MOMENT_ID,
    peakRate: 40,
  },
}

describe('eventSubjects', () => {
  it('a un schéma pour chaque sujet', () => {
    const subjects = sorted(Object.values(eventSubjects))

    expect(sorted(Object.keys(eventContracts))).toEqual(subjects)
    expect(sorted(Object.keys(samples))).toEqual(subjects)
  })

  it('suit la convention domaine[.ressource].événement', () => {
    for (const subject of Object.values(eventSubjects)) {
      expect(subject).toMatch(/^[a-z]+(\.[a-z-]+){1,2}$/)
    }
  })
})

describe.each(Object.keys(samples) as EventSubject[])('%s', (subject) => {
  it('fait un aller-retour encode puis decode sans perte', () => {
    const payload = samples[subject]

    expect(decodeEvent(subject, encodeEvent(subject, payload))).toEqual(payload)
  })

  it('refuse un payload vide', () => {
    expect(() => parseEvent(subject, {})).toThrow()
  })

  it("refuse un message qui n'est pas du JSON", () => {
    expect(() => decodeEvent(subject, 'pas du json')).toThrow()
  })
})

describe('validation des champs', () => {
  it('refuse un identifiant de chaîne non numérique', () => {
    expect(() =>
      parseEvent('chat.message.received', {
        ...samples['chat.message.received'],
        channelId: 'abc',
      }),
    ).toThrow()
  })

  it('accepte 500 emojis : ils comptent pour un caractère chacun', () => {
    const text = '😀'.repeat(500)

    expect(text).toHaveLength(1000)
    expect(() =>
      parseEvent('chat.message.received', { ...samples['chat.message.received'], text }),
    ).not.toThrow()
  })

  it('refuse 501 emojis', () => {
    expect(() =>
      parseEvent('chat.message.received', {
        ...samples['chat.message.received'],
        text: '😀'.repeat(501),
      }),
    ).toThrow()
  })

  it('refuse un message de plus de 500 caractères', () => {
    expect(() =>
      parseEvent('chat.message.received', {
        ...samples['chat.message.received'],
        text: 'a'.repeat(501),
      }),
    ).toThrow()
  })

  it("refuse une date qui n'est pas ISO 8601", () => {
    expect(() =>
      parseEvent('moment.detected', { ...samples['moment.detected'], detectedAt: 'hier' }),
    ).toThrow()
  })

  it.each([
    ['javascript:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    // Construit sans litteral http:// : le lint le reecrit en https://.
    ['https://clips.twitch.tv/AwkwardClipId'.replace('https', 'http')],
    ['https://evil.example/AwkwardClipId'],
    ['https://clips.twitch.tv.evil.example/AwkwardClipId'],
  ])("refuse l'url de clip %s", (url) => {
    expect(() => parseEvent('clip.confirmed', { ...samples['clip.confirmed'], url })).toThrow()
  })

  it.each([
    ['https://clips.twitch.tv/AwkwardClipId'],
    ['https://www.twitch.tv/some_streamer/clip/Abc'],
  ])("accepte l'url de clip %s", (url) => {
    expect(() => parseEvent('clip.confirmed', { ...samples['clip.confirmed'], url })).not.toThrow()
  })

  it('refuse un login avec des majuscules', () => {
    expect(() =>
      parseEvent('channel.live.changed', {
        ...samples['channel.live.changed'],
        channelLogin: 'Some_Streamer',
      }),
    ).toThrow()
  })

  it('accepte un clipId de 100 caractères et refuse au-delà', () => {
    const clip = samples['clip.confirmed']

    expect(() => parseEvent('clip.confirmed', { ...clip, clipId: 'a'.repeat(100) })).not.toThrow()
    expect(() => parseEvent('clip.confirmed', { ...clip, clipId: 'a'.repeat(101) })).toThrow()
  })

  it.each([['é'.repeat(10)], ['a/b'], ['a b'], ['']])('refuse le clipId %j', (clipId) => {
    const clip = samples['clip.confirmed']

    expect(() => parseEvent('clip.confirmed', { ...clip, clipId })).toThrow()
  })

  it("refuse un momentId qui n'est pas un uuid", () => {
    expect(() =>
      parseEvent('clip.confirmed', { ...samples['clip.confirmed'], momentId: 'abc' }),
    ).toThrow()
  })

  it('refuse un statut de clip inconnu', () => {
    expect(() => parseEvent('clip.failed', { ...samples['clip.failed'], status: 'oops' })).toThrow()
  })

  it('refuse un débit de messages négatif', () => {
    expect(() =>
      parseEvent('moment.detected', { ...samples['moment.detected'], peakRate: -1 }),
    ).toThrow()
  })

  it("n'encode pas un payload invalide", () => {
    expect(() =>
      encodeEvent('chat.message.received', {
        ...samples['chat.message.received'],
        channelId: 'abc',
      }),
    ).toThrow()
  })

  it('accepte une chaîne de texte comme entrée de decodeEvent', () => {
    const payload = samples['channel.live.changed']

    expect(decodeEvent('channel.live.changed', JSON.stringify(payload))).toEqual(payload)
  })
})
