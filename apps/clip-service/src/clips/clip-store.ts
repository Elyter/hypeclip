import type { MomentDetected } from '@hypeclip/contracts'

/** Jeton d'injection du stockage des clips. */
export const CLIP_STORE = Symbol('CLIP_STORE')

export type ClipStatus = 'confirmed' | 'failed' | 'pending' | 'skipped'

/**
 * Enregistrement des clips, un par moment. Implémenté avec Prisma dans PrismaClipStore.
 *
 * Chaque transition n'agit que sur un moment encore `pending` et renvoie false sinon : un moment
 * confirmé, en échec ou skipped ne change plus, même si deux exécutions du même job se croisent.
 */
export interface ClipStore {
  /** Annule une création réservée quand Twitch n'a sûrement pas créé de clip (refus, 429, token). */
  cancelCreation(momentId: string): Promise<void>
  find(momentId: string): Promise<null | StoredClip>
  /** Enregistre aussi l'identifiant Twitch, au cas où `markRequested` n'aurait pas pu le faire. */
  markConfirmed(momentId: string, clipId: string, url: string, confirmedAt: Date): Promise<boolean>
  markFailed(momentId: string, status: 'failed' | 'skipped', reason: string): Promise<boolean>
  /** Identifiant Twitch enregistré dès la création, et date de départ des 60 s. */
  markRequested(momentId: string, clipId: string, requestedAt: Date): Promise<boolean>
  /** Moments encore `pending`, les plus anciens d'abord : repris au démarrage. */
  pendingMomentIds(limit: number): Promise<string[]>
  /**
   * Réserve la création, avant d'appeler Twitch : `requested_at` rempli, `clip_id` vide. Renvoie
   * false si elle l'est déjà. Un job rejoué qui la trouve sait qu'un clip a peut-être été créé.
   */
  reserveCreation(momentId: string, at: Date): Promise<boolean>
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
