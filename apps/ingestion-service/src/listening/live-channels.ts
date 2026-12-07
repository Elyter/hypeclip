import type { LiveChannel } from './lease-store'

export const LIVE_CHANNEL_SOURCE = Symbol('LIVE_CHANNEL_SOURCE')

/** D'où vient la liste des chaînes à écouter. */
export interface LiveChannelSource {
  list(): Promise<LiveChannel[]>
}
