import type { z } from 'zod'

import {
  authLoginRequestSchema,
  authLogoutRequestSchema,
  authLogoutResponseSchema,
  authRefreshRequestSchema,
  authSessionResponseSchema,
} from './auth.js'
import {
  channelAddRequestSchema,
  channelAddResponseSchema,
  channelListRequestSchema,
  channelListResponseSchema,
  channelRemoveRequestSchema,
  channelRemoveResponseSchema,
} from './channel.js'
import {
  clipListRequestSchema,
  clipListResponseSchema,
  clipTrendingRequestSchema,
  clipTrendingResponseSchema,
  clipVoteRequestSchema,
  clipVoteResponseSchema,
} from './clip.js'
import { userGetRequestSchema, userGetResponseSchema } from './user.js'

/**
 * Sujets NATS des requêtes (un service demande, un autre répond). Convention :
 * `domaine[.ressource].action`, en minuscules, l'action au présent (`user.get`), ce qui les
 * distingue des événements, au passé. Détail dans docs/nats.md.
 */
export const requestSubjects = {
  authLogin: 'auth.login',
  authLogout: 'auth.logout',
  authRefresh: 'auth.refresh',
  channelAdd: 'channel.add',
  channelList: 'channel.list',
  channelRemove: 'channel.remove',
  clipList: 'clip.list',
  clipTrending: 'clip.trending',
  clipVote: 'clip.vote',
  userGet: 'user.get',
} as const

/** Schémas de la requête et de la réponse de chaque sujet. Toute nouvelle requête s'ajoute ici. */
export const requestContracts = {
  [requestSubjects.authLogin]: {
    request: authLoginRequestSchema,
    response: authSessionResponseSchema,
  },
  [requestSubjects.authLogout]: {
    request: authLogoutRequestSchema,
    response: authLogoutResponseSchema,
  },
  [requestSubjects.authRefresh]: {
    request: authRefreshRequestSchema,
    response: authSessionResponseSchema,
  },
  [requestSubjects.channelAdd]: {
    request: channelAddRequestSchema,
    response: channelAddResponseSchema,
  },
  [requestSubjects.channelList]: {
    request: channelListRequestSchema,
    response: channelListResponseSchema,
  },
  [requestSubjects.channelRemove]: {
    request: channelRemoveRequestSchema,
    response: channelRemoveResponseSchema,
  },
  [requestSubjects.clipList]: { request: clipListRequestSchema, response: clipListResponseSchema },
  [requestSubjects.clipTrending]: {
    request: clipTrendingRequestSchema,
    response: clipTrendingResponseSchema,
  },
  [requestSubjects.clipVote]: { request: clipVoteRequestSchema, response: clipVoteResponseSchema },
  [requestSubjects.userGet]: { request: userGetRequestSchema, response: userGetResponseSchema },
} as const

export type RequestPayload<S extends RequestSubject> = z.infer<
  (typeof requestContracts)[S]['request']
>

export type RequestSubject = keyof typeof requestContracts

export type ResponsePayload<S extends RequestSubject> = z.infer<
  (typeof requestContracts)[S]['response']
>

/** Valide une requête reçue, déjà désérialisée par le transport NestJS. Lève une erreur si elle ne respecte pas le contrat. */
export function parseRequest<S extends RequestSubject>(
  subject: S,
  data: unknown,
): RequestPayload<S> {
  return requestContracts[subject].request.parse(data) as RequestPayload<S>
}

/** Valide une réponse reçue. Lève une erreur si elle ne respecte pas le contrat. */
export function parseResponse<S extends RequestSubject>(
  subject: S,
  data: unknown,
): ResponsePayload<S> {
  return requestContracts[subject].response.parse(data) as ResponsePayload<S>
}
