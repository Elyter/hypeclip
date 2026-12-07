import { z } from 'zod'

import { channelIdSchema, timestampSchema } from './common.js'

/** Un message du chat d'une chaîne, publié par l'ingestion pour la détection. */
export const chatMessageReceivedSchema = z.object({
  authorId: z.string().min(1),
  channelId: channelIdSchema,
  messageId: z.string().min(1),
  sentAt: timestampSchema,
  // 500 caractères : limite d'un message Twitch.
  text: z.string().max(500),
})

export type ChatMessageReceived = z.infer<typeof chatMessageReceivedSchema>
