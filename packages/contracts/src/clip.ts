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
