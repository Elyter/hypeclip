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
