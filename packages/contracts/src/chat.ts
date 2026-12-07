import { z } from 'zod'

import { channelIdSchema, channelLoginSchema, timestampSchema } from './common.js'

const MAX_TEXT_LENGTH = 500

/** Un message du chat d'une chaîne, publié par l'ingestion pour la détection. */
export const chatMessageReceivedSchema = z.object({
  authorId: z.string().min(1),
  channelId: channelIdSchema,
  channelLogin: channelLoginSchema,
  messageId: z.string().min(1),
  sentAt: timestampSchema,
  // 500 caractères : limite d'un message Twitch. `max()` compte les unités UTF-16, donc un emoji
  // vaudrait 2 : on compte les points de code pour ne pas rejeter un message Twitch valide.
  text: z.string().refine((text) => [...text].length <= MAX_TEXT_LENGTH, {
    message: `Le message dépasse ${MAX_TEXT_LENGTH} caractères`,
  }),
})

export type ChatMessageReceived = z.infer<typeof chatMessageReceivedSchema>
