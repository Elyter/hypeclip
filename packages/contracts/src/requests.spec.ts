import { describe, expect, it } from 'vitest'

import {
  eventSubjects,
  parseRequest,
  parseResponse,
  requestContracts,
  type RequestPayload,
  type RequestSubject,
  requestSubjects,
  type ResponsePayload,
  type User,
} from './index.js'

const sorted = (values: string[]) => values.toSorted((a, b) => a.localeCompare(b))

const USER: User = {
  createdAt: '2026-12-07T09:30:00.000Z',
  displayName: 'Some_Streamer',
  id: '019af0c2-6b1e-7c3a-9d4e-0123456789ab',
  login: 'some_streamer',
  role: 'viewer',
  twitchId: '1234',
}

const samples: {
  [S in RequestSubject]: { request: RequestPayload<S>; response: ResponsePayload<S> }
} = {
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

  it('refuse une requête vide', () => {
    expect(() => parseRequest(subject, {})).toThrow()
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
