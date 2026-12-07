import { z } from 'zod'

import { channelIdSchema, channelLoginSchema, timestampSchema } from './common.js'

/** Le clip d'un moment est créé et confirmé par Twitch. */
export const clipConfirmedSchema = z.object({
  channelId: channelIdSchema,
  channelLogin: channelLoginSchema,
  clipId: z.string().min(1),
  confirmedAt: timestampSchema,
  momentId: z.uuid(),
  // https vers Twitch uniquement : l'url finit dans un lien du front, `javascript:` et `data:` sont exclus.
  url: z.url({ hostname: /^(clips|www)\.twitch\.tv$/, protocol: /^https$/ }),
})

export type ClipConfirmed = z.infer<typeof clipConfirmedSchema>

/** Le clip d'un moment n'a pas été créé : échec, ou refus de Twitch (skipped, sans nouvel essai). */
export const clipFailedSchema = z.object({
  channelId: channelIdSchema,
  failedAt: timestampSchema,
  momentId: z.uuid(),
  reason: z.string().min(1).max(500),
  status: z.enum(['failed', 'skipped']),
})

export type ClipFailed = z.infer<typeof clipFailedSchema>

/** Un clip du fil, tel que `clip-service` le décrit. Pour le POC, ce que porte `clip.confirmed`. */
export const clipSchema = clipConfirmedSchema

export type Clip = z.infer<typeof clipSchema>

/** Taille maximale d'une page du fil : au-delà, la requête est refusée. */
export const CLIP_LIST_MAX_LIMIT = 50

/**
 * Curseur de pagination, opaque pour l'appelant : seul `clip-service` sait le lire. On le
 * renvoie tel quel pour obtenir la page suivante. Caractères base64url, pour passer dans une url.
 */
export const clipCursorSchema = z
  .string()
  .regex(/^[\w-]+$/)
  .max(200)

/**
 * Requête `clip.list` : une page du fil, du plus récent au plus ancien (`confirmedAt` décroissant,
 * puis `clipId` pour départager). Sans `channelLogin`, le fil global ; sans `cursor`, la première
 * page. Le filtre porte sur le login, celui de l'url de la page d'une chaîne (`/channels/:login`).
 */
export const clipListRequestSchema = z.object({
  channelLogin: channelLoginSchema.optional(),
  cursor: clipCursorSchema.optional(),
  limit: z.int().min(1).max(CLIP_LIST_MAX_LIMIT),
})

export type ClipListRequest = z.infer<typeof clipListRequestSchema>

/** Réponse à `clip.list` : `nextCursor` vaut `null` sur la dernière page. */
export const clipListResponseSchema = z.object({
  clips: z.array(clipSchema).max(CLIP_LIST_MAX_LIMIT),
  nextCursor: clipCursorSchema.nullable(),
})

export type ClipListResponse = z.infer<typeof clipListResponseSchema>
