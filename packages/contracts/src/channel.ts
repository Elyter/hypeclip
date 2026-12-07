import { z } from 'zod'

import { channelIdSchema, channelLoginSchema, timestampSchema } from './common.js'

/** Une chaîne surveillée passe en live ou le quitte. */
export const channelLiveChangedSchema = z.object({
  changedAt: timestampSchema,
  channelId: channelIdSchema,
  channelLogin: channelLoginSchema,
  isLive: z.boolean(),
})

export type ChannelLiveChanged = z.infer<typeof channelLiveChangedSchema>

/** Nombre maximal de chaînes surveillées renvoyées par `channel.list`. */
export const WATCHED_CHANNELS_MAX = 500

/** Une chaîne surveillée (US3) : son chat est écouté quand elle est en live. */
export const watchedChannelSchema = z.object({
  addedAt: timestampSchema,
  channelId: channelIdSchema,
  channelLogin: channelLoginSchema,
  // Nom affiché par Twitch : peut contenir des majuscules et des caractères non latins.
  displayName: z.string().min(1).max(100),
})

export type WatchedChannel = z.infer<typeof watchedChannelSchema>

/** Requête `channel.add` : surveiller une chaîne, désignée par son login Twitch (en minuscules). */
export const channelAddRequestSchema = z.object({
  channelLogin: channelLoginSchema,
})

export type ChannelAddRequest = z.infer<typeof channelAddRequestSchema>

/**
 * Réponse à `channel.add` : `added`, `already-watched` (la chaîne l'était déjà, rien n'est
 * changé), `not-found` (aucun compte Twitch n'a ce login) ou `limit-reached` (déjà
 * `WATCHED_CHANNELS_MAX` chaînes : au-delà, `channel.list` ne pourrait pas toutes les renvoyer).
 */
export const channelAddResponseSchema = z.discriminatedUnion('status', [
  z.object({ channel: watchedChannelSchema, status: z.literal('added') }),
  z.object({ channel: watchedChannelSchema, status: z.literal('already-watched') }),
  z.object({ status: z.literal('not-found') }),
  z.object({ status: z.literal('limit-reached') }),
])

export type ChannelAddResponse = z.infer<typeof channelAddResponseSchema>

/** Requête `channel.remove` : ne plus surveiller une chaîne. */
export const channelRemoveRequestSchema = z.object({
  channelId: channelIdSchema,
})

export type ChannelRemoveRequest = z.infer<typeof channelRemoveRequestSchema>

/** Réponse à `channel.remove` : `removed` vaut `false` si la chaîne n'était pas surveillée. */
export const channelRemoveResponseSchema = z.object({
  removed: z.boolean(),
})

export type ChannelRemoveResponse = z.infer<typeof channelRemoveResponseSchema>

/** Requête `channel.list` : toutes les chaînes surveillées, sans paramètre. */
export const channelListRequestSchema = z.strictObject({})

export type ChannelListRequest = z.infer<typeof channelListRequestSchema>

/** Réponse à `channel.list` : les chaînes surveillées, par login, et si chacune est en live. */
export const channelListResponseSchema = z.object({
  channels: z.array(watchedChannelSchema.extend({ isLive: z.boolean() })).max(WATCHED_CHANNELS_MAX),
})

export type ChannelListResponse = z.infer<typeof channelListResponseSchema>
