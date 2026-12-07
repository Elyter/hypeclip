import type { EventPayload, EventSubject } from '@hypeclip/contracts'

import { parseEvent } from '@hypeclip/contracts'
import {
  TwitchApiError,
  TwitchAuthError,
  type TwitchClient,
  TwitchInputError,
} from '@hypeclip/twitch'
import { Inject, Injectable, Logger } from '@nestjs/common'

import { NatsService } from '../nats/nats.service'
import { CLIP_LOCK, type ClipLock } from './clip-lock'
import { CLIP_STORE, type ClipStore, type StoredClip } from './clip-store'

/** Un clip non confirmé par Twitch dans ce délai après sa création passe en échec (US7). */
export const CONFIRMATION_TIMEOUT_MS = 60_000
export const POLL_INTERVAL_MS = 5000
/** Longueur maximale de `reason` dans le contrat `clip.failed`. */
const MAX_REASON_LENGTH = 500

export const TWITCH_CLIPS = Symbol('TWITCH_CLIPS')
export type TwitchClips = Pick<TwitchClient, 'createClip' | 'getClip'>

export const CLOCK = Symbol('CLOCK')
export interface Clock {
  now(): Date
  sleep(ms: number): Promise<void>
}
export const systemClock: Clock = {
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER')
export type ClipOutcome = 'already-done' | 'confirmed' | 'failed' | 'skipped'

export type EventPublisher = Pick<NatsService, 'publish'>

/**
 * Crée le clip Twitch d'un moment puis attend sa confirmation, et publie `clip.confirmed` ou
 * `clip.failed`. Rejouable : un moment déjà traité est ignoré, et un clip déjà créé n'est que
 * confirmé, jamais recréé.
 */
@Injectable()
export class ClipCreator {
  private readonly logger = new Logger(ClipCreator.name)

  constructor(
    @Inject(CLIP_STORE) private readonly store: ClipStore,
    @Inject(CLIP_LOCK) private readonly lock: ClipLock,
    @Inject(TWITCH_CLIPS) private readonly twitch: TwitchClips,
    @Inject(EVENT_PUBLISHER) private readonly events: EventPublisher,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Lève une erreur pour que BullMQ retente le job (panne passagère), sauf au dernier essai : le
   * clip passe alors en échec.
   */
  async process(momentId: string, { lastAttempt }: { lastAttempt: boolean }): Promise<ClipOutcome> {
    const clip = await this.store.find(momentId)

    if (!clip) {
      this.logger.warn(`Moment ${momentId} introuvable : job ignoré`)

      return 'already-done'
    }

    if (clip.status !== 'pending') {
      return 'already-done'
    }

    const token = await this.lock.acquire(momentId)

    if (!token) {
      throw new ClipLockedError(momentId)
    }

    try {
      return await this.createAndConfirm(clip)
    } catch (error) {
      if (error instanceof TwitchApiError && error.status === 403 && !clip.clipId) {
        return await this.fail(clip, 'skipped', `Twitch a refusé le clip : ${error.message}`)
      }

      if (isRetryable(error) && !lastAttempt) {
        throw error
      }

      this.logger.error(`Clip du moment ${momentId} en échec`, (error as Error).stack)

      return await this.fail(clip, 'failed', failureReason(error))
    } finally {
      await this.lock.release(momentId, token)
    }
  }

  private async confirm(clip: StoredClip, clipId: string, url: string): Promise<ClipOutcome> {
    const confirmedAt = this.clock.now()
    // Validé avant l'écriture : une url refusée par le contrat ne marque pas le clip confirmé.
    const event = parseEvent('clip.confirmed', {
      channelId: clip.channelId,
      channelLogin: clip.channelLogin,
      clipId,
      confirmedAt: confirmedAt.toISOString(),
      momentId: clip.momentId,
      url,
    })

    await this.store.markConfirmed(clip.momentId, url, confirmedAt)
    this.publish('clip.confirmed', event)
    this.logger.log(`Clip ${clipId} confirmé pour le moment ${clip.momentId}`)

    return 'confirmed'
  }

  private async createAndConfirm(clip: StoredClip): Promise<ClipOutcome> {
    let { clipId, requestedAt } = clip

    if (!clipId || !requestedAt) {
      const created = await this.twitch.createClip(clip.channelId)
      clipId = created.id
      requestedAt = this.clock.now()
      // Enregistré avant d'attendre la confirmation : un job rejoué ne recrée pas de clip.
      await this.store.markRequested(clip.momentId, clipId, requestedAt)
      clip.clipId = clipId
    }

    const deadline = requestedAt.getTime() + CONFIRMATION_TIMEOUT_MS

    for (;;) {
      const confirmed = await this.twitch.getClip(clipId)

      if (confirmed) {
        return this.confirm(clip, clipId, confirmed.url)
      }

      const remaining = deadline - this.clock.now().getTime()

      if (remaining <= 0) {
        return this.fail(clip, 'failed', 'Clip non confirmé par Twitch au bout de 60 s')
      }

      await this.clock.sleep(Math.min(POLL_INTERVAL_MS, remaining))
    }
  }

  private async fail(
    clip: StoredClip,
    status: 'failed' | 'skipped',
    reason: string,
  ): Promise<ClipOutcome> {
    const shortReason = reason.slice(0, MAX_REASON_LENGTH)

    await this.store.markFailed(clip.momentId, status, shortReason)
    this.publish('clip.failed', {
      channelId: clip.channelId,
      failedAt: this.clock.now().toISOString(),
      momentId: clip.momentId,
      reason: shortReason,
      status,
    })
    this.logger.warn(`Clip du moment ${clip.momentId} : ${status} (${shortReason})`)

    return status
  }

  private publish<S extends EventSubject>(subject: S, payload: EventPayload<S>): void {
    this.events.publish(subject, payload)
  }
}

/** Un autre worker crée déjà ce clip : le job est retenté plus tard, sans rien marquer. */
export class ClipLockedError extends Error {
  constructor(momentId: string) {
    super(`Clip du moment ${momentId} déjà en cours de création`)
    this.name = 'ClipLockedError'
  }
}

/** Raison publiée dans `clip.failed` : le détail des erreurs internes reste dans les logs. */
function failureReason(error: unknown): string {
  if (error instanceof TwitchAuthError) {
    return 'Token Twitch du bot refusé'
  }

  if (error instanceof TwitchApiError) {
    return `Twitch a répondu ${error.status} : ${error.message}`
  }

  return 'Erreur interne de clip-service'
}

/** Les pannes passagères se retentent ; un refus de Twitch ou une erreur de configuration, non. */
function isRetryable(error: unknown): boolean {
  if (error instanceof TwitchInputError || error instanceof TwitchAuthError) {
    return false
  }

  if (error instanceof TwitchApiError) {
    return error.status === 429 || error.status >= 500
  }

  // Base de données ou Redis : probablement une panne passagère.
  return true
}
