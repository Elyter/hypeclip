import { z } from 'zod'

import { channelLoginSchema, timestampSchema } from './common.js'

/** Rôles d'un utilisateur. Un compte créé à la première connexion est `viewer`. */
export const roles = ['admin', 'streamer', 'viewer'] as const

export const roleSchema = z.enum(roles)

export type Role = z.infer<typeof roleSchema>

/** Identifiant Twitch d'un utilisateur (user_id), une suite de chiffres. */
export const twitchUserIdSchema = z.string().regex(/^\d{1,20}$/)

/** Un compte Hypeclip, tel que `user-service` le décrit aux autres services. */
export const userSchema = z.object({
  createdAt: timestampSchema,
  // Nom affiché par Twitch : peut contenir des majuscules et des caractères non latins.
  displayName: z.string().min(1).max(100),
  id: z.uuid(),
  // Même format que le login d'une chaîne : une chaîne Twitch est un compte.
  login: channelLoginSchema,
  role: roleSchema,
  twitchId: twitchUserIdSchema,
})

export type User = z.infer<typeof userSchema>

/** Requête `user.get` : un compte par son identifiant. */
export const userGetRequestSchema = z.object({
  userId: z.uuid(),
})

export type UserGetRequest = z.infer<typeof userGetRequestSchema>

/** Réponse à `user.get` : `user` vaut `null` si le compte n'existe pas. */
export const userGetResponseSchema = z.object({
  user: userSchema.nullable(),
})

export type UserGetResponse = z.infer<typeof userGetResponseSchema>
