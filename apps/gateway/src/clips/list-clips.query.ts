import { channelLoginSchema, CLIP_LIST_MAX_LIMIT, clipCursorSchema } from '@hypeclip/contracts'
import { z } from 'zod'

/** Taille d'une page du fil (US8). */
export const DEFAULT_PAGE_SIZE = 20

/**
 * Une valeur vide (`?channelLogin=`) compte comme absente : un champ de formulaire laissé vide ne
 * doit pas casser le fil global. Le schéma reste celui du contrat pour Swagger.
 */
function emptyAsAbsent<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), schema.optional())
}

/** Paramètres de `GET /clips`. Les valeurs de query sont des chaînes : `limit` est converti. */
export const listClipsQuerySchema = z.object({
  channelLogin: emptyAsAbsent(channelLoginSchema).meta({
    description: 'Login Twitch de la chaîne, en minuscules. Absent ou vide : le fil global.',
  }),
  cursor: emptyAsAbsent(clipCursorSchema).meta({
    description: 'Le `nextCursor` de la page précédente. Absent ou vide : la première page.',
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
