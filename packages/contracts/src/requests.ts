import type { z } from 'zod'

import { clipListRequestSchema, clipListResponseSchema } from './clip.js'

/**
 * Sujets NATS des requêtes (un service demande, un autre répond). Convention :
 * `domaine[.ressource].action`, en minuscules, l'action au présent (`clip.list`), ce qui les
 * distingue des événements, au passé. Détail dans docs/nats.md.
 */
export const requestSubjects = {
  clipList: 'clip.list',
} as const

/** Schémas de la requête et de la réponse de chaque sujet. Toute nouvelle requête s'ajoute ici. */
export const requestContracts = {
  [requestSubjects.clipList]: { request: clipListRequestSchema, response: clipListResponseSchema },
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
