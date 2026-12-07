import { channelLoginSchema, CLIP_LIST_MAX_LIMIT, clipCursorSchema } from '@hypeclip/contracts'
import { z } from 'zod'

/** Taille d'une page du fil (US8). */
export const DEFAULT_PAGE_SIZE = 20

/** Paramètres de `GET /clips`. Les valeurs de query sont des chaînes : `limit` est converti. */
export const listClipsQuerySchema = z.object({
  channelLogin: channelLoginSchema.optional().meta({
    description: 'Login Twitch de la chaîne, en minuscules. Absent : le fil global.',
  }),
  cursor: clipCursorSchema.optional().meta({
    description: 'Le `nextCursor` de la page précédente. Absent : la première page.',
  }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CLIP_LIST_MAX_LIMIT)
    .default(DEFAULT_PAGE_SIZE)
    .meta({ description: 'Nombre de clips de la page.' }),
})

export type ListClipsQuery = z.output<typeof listClipsQuerySchema>
