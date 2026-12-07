import type { z } from 'zod'

import { channelLiveChangedSchema } from './channel.js'
import { chatMessageReceivedSchema } from './chat.js'
import { clipConfirmedSchema, clipFailedSchema } from './clip.js'
import { momentDetectedSchema } from './moment.js'

/**
 * Sujets NATS des événements. Convention : `domaine[.ressource].événement`, en minuscules,
 * séparé par '.', l'événement au passé (`chat.message.received`, `clip.confirmed`). Détail dans docs/nats.md.
 */
export const eventSubjects = {
  channelLiveChanged: 'channel.live.changed',
  chatMessageReceived: 'chat.message.received',
  clipConfirmed: 'clip.confirmed',
  clipFailed: 'clip.failed',
  momentDetected: 'moment.detected',
} as const

/** Schéma du payload de chaque sujet. Tout nouvel événement s'ajoute ici. */
export const eventContracts = {
  [eventSubjects.channelLiveChanged]: channelLiveChangedSchema,
  [eventSubjects.chatMessageReceived]: chatMessageReceivedSchema,
  [eventSubjects.clipConfirmed]: clipConfirmedSchema,
  [eventSubjects.clipFailed]: clipFailedSchema,
  [eventSubjects.momentDetected]: momentDetectedSchema,
} as const

export type EventPayload<S extends EventSubject> = z.infer<(typeof eventContracts)[S]>

export type EventSubject = keyof typeof eventContracts

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Désérialise puis valide un message reçu. Lève une erreur si le payload ne respecte pas le contrat. */
export function decodeEvent<S extends EventSubject>(
  subject: S,
  data: string | Uint8Array,
): EventPayload<S> {
  const text = typeof data === 'string' ? data : decoder.decode(data)

  return parseEvent(subject, JSON.parse(text))
}

/** Valide un payload puis le sérialise en JSON, prêt à être publié sur NATS. */
export function encodeEvent<S extends EventSubject>(
  subject: S,
  payload: EventPayload<S>,
): Uint8Array {
  const parsed = eventContracts[subject].parse(payload)

  return encoder.encode(JSON.stringify(parsed))
}

/** Valide un payload déjà désérialisé (par exemple par un transport NestJS). */
export function parseEvent<S extends EventSubject>(subject: S, data: unknown): EventPayload<S> {
  return eventContracts[subject].parse(data) as EventPayload<S>
}
