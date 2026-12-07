import type { MomentDetected } from '@hypeclip/contracts'

/** Jeton d'injection du stockage des clips. */
export const CLIP_STORE = Symbol('CLIP_STORE')

export type ClipStatus = 'confirmed' | 'failed' | 'pending' | 'skipped'

/** Enregistrement des clips, un par moment. Implémenté avec Prisma dans PrismaClipStore. */
export interface ClipStore {
  find(momentId: string): Promise<null | StoredClip>
  markConfirmed(momentId: string, url: string, confirmedAt: Date): Promise<void>
  markFailed(momentId: string, status: 'failed' | 'skipped', reason: string): Promise<void>
  /** Identifiant Twitch enregistré dès la création : un job rejoué ne recrée pas de clip. */
  markRequested(momentId: string, clipId: string, requestedAt: Date): Promise<void>
  /** Enregistre le moment en attente. Sans effet s'il l'est déjà (message reçu deux fois). */
  savePending(moment: MomentDetected): Promise<void>
}

export interface StoredClip {
  channelId: string
  channelLogin: string
  clipId: null | string
  momentId: string
  requestedAt: Date | null
  status: ClipStatus
}
