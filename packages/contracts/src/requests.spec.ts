import { describe, expect, it } from 'vitest'

import {
  authAccessSchema,
  type AuthSession,
  type Clip,
  CLIP_LIST_MAX_LIMIT,
  CLIP_TRENDING_MAX_LIMIT,
  eventSubjects,
  parseRequest,
  parseResponse,
  requestContracts,
  type RequestPayload,
  type RequestSubject,
  requestSubjects,
  type ResponsePayload,
  type User,
  WATCHED_CHANNELS_MAX,
  type WatchedChannel,
} from './index.js'

const sorted = (values: string[]) => values.toSorted((a, b) => a.localeCompare(b))

const CLIP: Clip = {
  channelId: '1234',
  channelLogin: 'some_streamer',
  clipId: 'AwkwardClipId',
  confirmedAt: '2026-12-07T09:30:00.000Z',
  momentId: '3f2a9c10-1111-4222-8333-0123456789ab',
  url: 'https://clips.twitch.tv/AwkwardClipId',
}

const USER: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}

// 43 caractères base64url, comme un vrai refresh token.
const REFRESH_TOKEN = 'q7ZAxk2nN5fQ-yZ0bU3c_'.padEnd(43, 'x')

const SESSION: AuthSession = {
  accessToken: 'eyJhbGciOiJSUzI1NiJ9.eyJyb2xlIjoidmlld2VyIn0.c2lnbmF0dXJl',
  accessTokenExpiresAt: '2026-12-07T09:45:00.000Z',
  refreshToken: REFRESH_TOKEN,
  refreshTokenExpiresAt: '2027-01-06T09:30:00.000Z',
  user: USER,
}

const CHANNEL: WatchedChannel = {
  addedAt: '2026-12-07T09:30:00.000Z',
  channelId: '12345678',
  channelLogin: 'some_streamer',
  displayName: 'Some_Streamer',
}

// Sujets sans paramètre : leur requête est un objet vide.
const WITHOUT_PARAMS = new Set<RequestSubject>(['channel.list'])

const samples: {
  [S in RequestSubject]: { request: RequestPayload<S>; response: ResponsePayload<S> }
} = {
  'auth.login': {
    request: { code: 'gulfwdmys5lsm6qyz4xiz9q32l10' },
    response: { session: SESSION },
  },
  'auth.logout': { request: { refreshToken: REFRESH_TOKEN }, response: { revoked: true } },
  'auth.refresh': { request: { refreshToken: REFRESH_TOKEN }, response: { session: SESSION } },
  'channel.add': {
    request: { channelLogin: CHANNEL.channelLogin },
    response: { channel: CHANNEL, status: 'added' },
  },
  'channel.list': { request: {}, response: { channels: [{ ...CHANNEL, isLive: true }] } },
  'channel.remove': { request: { channelId: CHANNEL.channelId }, response: { removed: true } },
  'clip.list': {
    request: {
      channelLogin: 'some_streamer',
      cursor: 'MjAyNi0xMi0wN1QwOTozMDowMC4wMDBa',
      limit: 20,
    },
    response: { clips: [CLIP], nextCursor: 'MjAyNi0xMi0wN1QwOTozMDowMC4wMDBa' },
  },
  'clip.trending': { request: { limit: 20 }, response: { clips: [{ ...CLIP, score: 12 }] } },
  'clip.vote': {
    request: { clipId: CLIP.clipId, userId: USER.id, value: -1 },
    response: { score: 11 },
  },
  'user.get': { request: { userId: USER.id }, response: { user: USER } },
}

describe('requestSubjects', () => {
  it('a un contrat et un exemple pour chaque sujet', () => {
    const subjects = sorted(Object.values(requestSubjects))

    expect(sorted(Object.keys(requestContracts))).toEqual(subjects)
    expect(sorted(Object.keys(samples))).toEqual(subjects)
  })

  it('suit la convention domaine[.ressource].action', () => {
    for (const subject of Object.values(requestSubjects)) {
      expect(subject).toMatch(/^[a-z]+(\.[a-z-]+){1,2}$/)
    }
  })

  it("ne réutilise aucun sujet d'événement", () => {
    const events = new Set<string>(Object.values(eventSubjects))

    for (const subject of Object.values(requestSubjects)) {
      expect(events.has(subject)).toBe(false)
    }
  })
})

describe.each(Object.keys(samples) as RequestSubject[])('%s', (subject) => {
  it("accepte la requête et la réponse de l'exemple", () => {
    const { request, response } = samples[subject]

    expect(parseRequest(subject, request)).toEqual(request)
    expect(parseResponse(subject, response)).toEqual(response)
  })

  it.skipIf(WITHOUT_PARAMS.has(subject))('refuse une requête vide', () => {
    expect(() => parseRequest(subject, {})).toThrow()
  })
})

describe('clip.vote', () => {
  it('accepte un clip inconnu', () => {
    expect(parseResponse('clip.vote', { score: null })).toEqual({ score: null })
  })

  it.each([[0], [2], [-2], [0.5], ['1']])('refuse la valeur de vote %j', (value) => {
    expect(() =>
      parseRequest('clip.vote', { clipId: CLIP.clipId, userId: USER.id, value }),
    ).toThrow()
  })

  it("refuse un utilisateur qui n'est pas un uuid", () => {
    expect(() =>
      parseRequest('clip.vote', { clipId: CLIP.clipId, userId: '42', value: 1 }),
    ).toThrow()
  })
})

describe('clip.trending', () => {
  it.each([[0], [CLIP_TRENDING_MAX_LIMIT + 1]])('refuse la limite %j', (limit) => {
    expect(() => parseRequest('clip.trending', { limit })).toThrow()
  })

  it('refuse un clip sans score', () => {
    expect(() => parseResponse('clip.trending', { clips: [CLIP] })).toThrow()
  })
})

describe('clip.list', () => {
  it('accepte la première page du fil global : ni chaîne ni curseur', () => {
    expect(parseRequest('clip.list', { limit: 20 })).toEqual({ limit: 20 })
  })

  it('accepte la dernière page : pas de curseur suivant', () => {
    expect(parseResponse('clip.list', { clips: [], nextCursor: null })).toEqual({
      clips: [],
      nextCursor: null,
    })
  })

  it.each([[0], [CLIP_LIST_MAX_LIMIT + 1], [2.5]])('refuse une taille de page de %s', (limit) => {
    expect(() => parseRequest('clip.list', { limit })).toThrow()
  })

  it('refuse un login de chaîne avec des majuscules', () => {
    expect(() => parseRequest('clip.list', { channelLogin: 'Some_Streamer', limit: 20 })).toThrow()
  })

  it.each([['a/b'], ['a b'], ['a'.repeat(201)]])('refuse le curseur %s', (cursor) => {
    expect(() => parseRequest('clip.list', { cursor, limit: 20 })).toThrow()
  })

  it('refuse une page plus longue que la taille maximale', () => {
    const clips = Array.from({ length: CLIP_LIST_MAX_LIMIT + 1 }, () => CLIP)

    expect(() => parseResponse('clip.list', { clips, nextCursor: null })).toThrow()
  })

  it("refuse un clip dont l'url ne mène pas à Twitch", () => {
    const clip = { ...CLIP, url: 'https://evil.example/AwkwardClipId' }

    expect(() => parseResponse('clip.list', { clips: [clip], nextCursor: null })).toThrow()
  })

  it('refuse un curseur sur une page vide : elle est forcément la dernière', () => {
    expect(() =>
      parseResponse('clip.list', { clips: [], nextCursor: 'MjAyNi0xMi0wN1QwOTozMDowMC4wMDBa' }),
    ).toThrow()
  })

  it("refuse un clip dont l'identifiant dépasse 100 caractères", () => {
    const clip = { ...CLIP, clipId: 'a'.repeat(101) }

    expect(() => parseResponse('clip.list', { clips: [clip], nextCursor: null })).toThrow()
  })

  it('accepte un curseur qui encode le pire cas : date à la microseconde et clipId de 100', () => {
    const position = `2026-12-07T09:30:00.123456Z|${'a'.repeat(100)}`
    const cursor = Buffer.from(position).toString('base64url')

    expect(parseResponse('clip.list', { clips: [CLIP], nextCursor: cursor }).nextCursor).toBe(
      cursor,
    )
  })

  it('refuse une réponse sans nextCursor', () => {
    expect(() => parseResponse('clip.list', { clips: [] })).toThrow()
  })
})

describe('user.get', () => {
  it('accepte un compte introuvable', () => {
    expect(parseResponse('user.get', { user: null })).toEqual({ user: null })
  })

  it("refuse un identifiant qui n'est pas un uuid", () => {
    expect(() => parseRequest('user.get', { userId: '42' })).toThrow()
  })

  it('refuse un rôle inconnu', () => {
    expect(() => parseResponse('user.get', { user: { ...USER, role: 'root' } })).toThrow()
  })

  it('refuse un identifiant Twitch non numérique', () => {
    expect(() => parseResponse('user.get', { user: { ...USER, twitchId: 'abc' } })).toThrow()
  })
})

describe('channel.*', () => {
  it('channel.add accepte une chaîne inconnue de Twitch, sans chaîne', () => {
    expect(parseResponse('channel.add', { status: 'not-found' })).toEqual({ status: 'not-found' })
  })

  it('channel.add accepte la limite de chaînes atteinte, sans chaîne', () => {
    const response = { status: 'limit-reached' }

    expect(parseResponse('channel.add', response)).toEqual(response)
  })

  it('channel.add accepte une chaîne déjà surveillée', () => {
    const response = { channel: CHANNEL, status: 'already-watched' }

    expect(parseResponse('channel.add', response)).toEqual(response)
  })

  it('channel.add refuse un statut inconnu ou une chaîne absente', () => {
    expect(() => parseResponse('channel.add', { channel: CHANNEL, status: 'removed' })).toThrow()
    expect(() => parseResponse('channel.add', { status: 'added' })).toThrow()
  })

  it.each([['Some_Streamer'], ['a'.repeat(26)], ['some streamer']])(
    'channel.add refuse le login %s',
    (channelLogin) => {
      expect(() => parseRequest('channel.add', { channelLogin })).toThrow()
    },
  )

  it('channel.remove refuse un identifiant non numérique', () => {
    expect(() => parseRequest('channel.remove', { channelId: 'some_streamer' })).toThrow()
  })

  it('channel.list refuse un paramètre inattendu', () => {
    expect(() => parseRequest('channel.list', { channelLogin: 'some_streamer' })).toThrow()
  })

  it('channel.list refuse plus de 500 chaînes', () => {
    const channels = Array.from({ length: WATCHED_CHANNELS_MAX + 1 }, () => ({
      ...CHANNEL,
      isLive: false,
    }))

    expect(() => parseResponse('channel.list', { channels })).toThrow()
  })
})

describe('auth.*', () => {
  it.each([
    ['trop court', 'a'.repeat(42)],
    ['avec du padding', `${'a'.repeat(43)}=`],
    ['hors base64url', `${'a+'.repeat(21)}a`],
  ])('auth.refresh refuse un refresh token %s', (_label, refreshToken) => {
    expect(() => parseRequest('auth.refresh', { refreshToken })).toThrow()
  })

  it.each([[''], ['a'.repeat(513)]])(
    'auth.login refuse un code vide ou de plus de 512 caractères',
    (code) => {
      expect(() => parseRequest('auth.login', { code })).toThrow()
    },
  )

  it('accepte une session nulle (code ou token refusé)', () => {
    expect(parseResponse('auth.refresh', { session: null })).toEqual({ session: null })
  })

  it('authAccessSchema ne contient pas le refresh token', () => {
    const access = authAccessSchema.parse(SESSION)

    expect(access).not.toHaveProperty('refreshToken')
    expect(access).not.toHaveProperty('refreshTokenExpiresAt')
    expect(access.user).toEqual(USER)
  })
})
