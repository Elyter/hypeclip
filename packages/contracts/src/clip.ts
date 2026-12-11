import { z } from 'zod'

import { channelIdSchema, channelLoginSchema, timestampSchema } from './common.js'

/** Le clip d'un moment est créé et confirmé par Twitch. */
export const clipConfirmedSchema = z.object({
  channelId: channelIdSchema,
  channelLogin: channelLoginSchema,
  // Borné, et en ASCII, pour que le curseur de `clip.list` tienne en 200 caractères. Pire cas :
  // `confirmedAt` à la microseconde (27 caractères) + un séparateur + 100 caractères de `clipId`,
  // soit 128 octets et 171 caractères en base64url. L'ASCII garantit 1 octet par caractère. Même
  // règle que `packages/twitch` ; les identifiants Twitch sont bien plus courts.
  clipId: z.string().regex(/^[\w-]{1,100}$/),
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
 * Requête `clip.list` : une page du fil, du plus récent au plus ancien. Ordre de tri :
 * `confirmedAt DESC, puis clipId DESC` (`clipId` départage deux clips confirmés au même instant).
 * Le curseur se compare dans le même sens : la page suivante commence au premier clip strictement
 * après `(confirmedAt, clipId)` du dernier clip reçu, sinon la pagination saute ou répète des clips.
 * Sans `channelLogin`, le fil global ; sans `cursor`, la première page. Le filtre porte sur le
 * login, celui de l'url de la page d'une chaîne (`/channels/:login`).
 */
export const clipListRequestSchema = z.object({
  channelLogin: channelLoginSchema.optional(),
  cursor: clipCursorSchema.optional(),
  limit: z.int().min(1).max(CLIP_LIST_MAX_LIMIT),
})

export type ClipListRequest = z.infer<typeof clipListRequestSchema>

/**
 * Réponse à `clip.list` : `nextCursor` vaut `null` sur la dernière page. Une page vide est toujours
 * la dernière : avec un curseur, un client qui boucle jusqu'à `null` redemanderait sans fin.
 */
export const clipListResponseSchema = z
  .object({
    clips: z.array(clipSchema).max(CLIP_LIST_MAX_LIMIT),
    nextCursor: clipCursorSchema.nullable(),
  })
  .refine((page) => page.clips.length > 0 || page.nextCursor === null, {
    message: 'Une page vide ne peut pas avoir de curseur suivant',
    path: ['nextCursor'],
  })

export type ClipListResponse = z.infer<typeof clipListResponseSchema>

/** Un vote : +1 ou -1. */
export const clipVoteValueSchema = z.union([z.literal(1), z.literal(-1)])

/**
 * Requête `clip.vote` (US14) : le vote d'un utilisateur connecté sur un clip. Un utilisateur a un
 * seul vote par clip : voter à nouveau remplace son vote, il ne s'ajoute pas.
 */
export const clipVoteRequestSchema = z.object({
  clipId: clipConfirmedSchema.shape.clipId,
  userId: z.uuid(),
  value: clipVoteValueSchema,
})

export type ClipVoteRequest = z.infer<typeof clipVoteRequestSchema>

/** Réponse à `clip.vote` : la somme des votes du clip, `null` si aucun clip confirmé n'a cet id. */
export const clipVoteResponseSchema = z.object({
  score: z.int().nullable(),
})

export type ClipVoteResponse = z.infer<typeof clipVoteResponseSchema>

/** Nombre maximal de clips renvoyés par `clip.trending`. */
export const CLIP_TRENDING_MAX_LIMIT = 50

/** Requête `clip.trending` (US14) : les clips tendance, les mieux notés compte tenu de leur âge. */
export const clipTrendingRequestSchema = z.object({
  limit: z.int().min(1).max(CLIP_TRENDING_MAX_LIMIT),
})

export type ClipTrendingRequest = z.infer<typeof clipTrendingRequestSchema>

/** Réponse à `clip.trending` : du plus tendance au moins tendance, avec la somme des votes. */
export const clipTrendingResponseSchema = z.object({
  clips: z.array(clipSchema.extend({ score: z.int() })).max(CLIP_TRENDING_MAX_LIMIT),
})

export type ClipTrendingResponse = z.infer<typeof clipTrendingResponseSchema>
