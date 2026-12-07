import { z } from 'zod'

import { channelIdSchema, channelLoginSchema, timestampSchema } from './common.js'

/** Un moment fort repéré dans le chat, publié par la détection pour la création du clip. */
export const momentDetectedSchema = z.object({
  // Messages par seconde avant le pic, base de comparaison.
  baselineRate: z.number().nonnegative(),
  channelId: channelIdSchema,
  channelLogin: channelLoginSchema,
  detectedAt: timestampSchema,
  momentId: z.uuid(),
  // Messages par seconde au sommet du pic.
  peakRate: z.number().nonnegative(),
})

export type MomentDetected = z.infer<typeof momentDetectedSchema>
