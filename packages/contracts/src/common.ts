import { z } from 'zod'

/** Identifiant Twitch d'une chaîne (broadcaster_id), une suite de chiffres. */
export const channelIdSchema = z.string().regex(/^\d{1,20}$/)

/** Login Twitch d'une chaîne, en minuscules. */
export const channelLoginSchema = z.string().regex(/^[a-z0-9_]{1,25}$/)

/** Date au format ISO 8601, par exemple 2026-12-07T09:30:00.000Z. */
export const timestampSchema = z.iso.datetime()
