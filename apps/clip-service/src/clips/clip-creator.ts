import type { EventPayload, EventSubject } from '@hypeclip/contracts'

import { parseEvent } from '@hypeclip/contracts'
import {
  TwitchApiError,
  TwitchAuthError,
  type TwitchClient,
  TwitchInputError,
} from '@hypeclip/twitch'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { ZodError } from 'zod'

import { NatsService } from '../nats/nats.service'
import { CLIP_LOCK, type ClipLock } from './clip-lock'
import { CLIP_STORE, type ClipStore, type StoredClip } from './clip-store'

/** Un clip non confirmé par Twitch dans ce délai après sa création passe en échec (US7). */
export const CONFIRMATION_TIMEOUT_MS = 60_000
export const POLL_INTERVAL_MS = 5000
/** Essais sur place pour enregistrer l'identifiant Twitch, avant de continuer sans lui. */
export const RECORD_ATTEMPTS = 3
const RECORD_RETRY_MS = 500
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
 * `clip.failed`. Rejouable : un moment déjà traité est ignoré, et Twitch n'est appelé qu'une fois
 * par moment pour créer le clip (au plus un clip, quitte à passer le moment en échec).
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
   * Passe en échec un moment encore `pending` dont le job ne sera plus retenté (essais épuisés,
   * erreur levée avant de pouvoir le marquer). Sans effet sur un moment déjà fini.
   */
  async abandon(momentId: string, error: unknown): Promise<void> {
    const clip = await this.store.find(momentId)

    if (clip?.status === 'pending') {
      await this.fail(clip, 'failed', failureReason(error))
    }
  }

  /**
   * Lève une erreur pour que BullMQ retente le job (panne passagère), sauf au dernier essai : le
   * clip passe alors en échec. Lève ClipLockedError si un autre worker tient le moment.
   */
  async process(momentId: string, { lastAttempt }: { lastAttempt: boolean }): Promise<ClipOutcome> {
    let clip: null | StoredClip = null
    let token: null | string = null

    try {
      // Un moment fini ne prend pas le verrou.
      const before = await this.store.find(momentId)

      if (before?.status !== 'pending') {
        return 'already-done'
      }

      token = await this.lock.acquire(momentId)

      if (!token) {
        throw new ClipLockedError(momentId)
      }

      // Relu sous le verrou : un autre worker vient peut-être de le finir ou de créer le clip.
      clip = await this.store.find(momentId)

      if (clip?.status !== 'pending') {
        return 'already-done'
      }

      return await this.createAndConfirm(clip, token)
    } catch (error) {
      // Sans la ligne, rien à marquer : l'écouteur des jobs en échec s'en charge au dernier essai.
      if (error instanceof ClipLockedError || !clip) {
        throw error
      }

      if (error instanceof TwitchApiError && error.status === 403 && !clip.clipId) {
        return await this.fail(clip, 'skipped', `Twitch a refusé le clip : ${error.message}`)
      }

      if (isRetryable(error) && !lastAttempt) {
        throw error
      }

      this.logger.error(`Clip du moment ${momentId} en échec`, (error as Error).stack)

      return await this.fail(clip, 'failed', failureReason(error))
    } finally {
      if (token) {
        await this.releaseLock(momentId, token)
      }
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

    if (!(await this.store.markConfirmed(clip.momentId, clipId, url, confirmedAt))) {
      this.logger.warn(`Moment ${clip.momentId} déjà fini ailleurs : clip.confirmed non publié`)

      return 'already-done'
    }

    this.publish('clip.confirmed', event)
    this.logger.log(`Clip ${clipId} confirmé pour le moment ${clip.momentId}`)

    return 'confirmed'
  }

  /** Réserve la création en base, appelle Twitch une seule fois, puis enregistre l'identifiant. */
  private async create(clip: StoredClip): Promise<{ clipId: string; requestedAt: Date }> {
    // Création réservée par un essai précédent, sans identifiant enregistré : Twitch a peut-être
    // créé le clip. Le rappeler pourrait en créer un second.
    if (clip.requestedAt) {
      throw new UncertainCreationError('création interrompue avant l’enregistrement du clip')
    }

    if (!(await this.store.reserveCreation(clip.momentId, this.clock.now()))) {
      // Le moment a changé depuis sa lecture sous le verrou : l'essai suivant le relira.
      throw new Error(`Création du clip du moment ${clip.momentId} déjà réservée`)
    }

    let created

    try {
      created = await this.twitch.createClip(clip.channelId)
    } catch (error) {
      if (!creationRejected(error)) {
        throw new UncertainCreationError(failureReason(error), { cause: error })
      }

      // Twitch n'a pas créé de clip : un nouvel essai peut le redemander sans risque.
      await this.store.cancelCreation(clip.momentId).catch((cancelError: unknown) => {
        this.logger.warn(`Réservation non annulée : ${(cancelError as Error).message}`)
      })

      throw error
    }

    const requestedAt = this.clock.now()
    clip.clipId = created.id
    await this.recordRequested(clip.momentId, created.id, requestedAt)

    return { clipId: created.id, requestedAt }
  }

  private async createAndConfirm(clip: StoredClip, lockToken: string): Promise<ClipOutcome> {
    const { clipId, requestedAt } =
      clip.clipId && clip.requestedAt
        ? { clipId: clip.clipId, requestedAt: clip.requestedAt }
        : await this.create(clip)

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
      // Le job peut durer plus longtemps que le verrou (création lente, puis 60 s d'attente).
      await this.extendLock(clip.momentId, lockToken)
    }
  }

  private async extendLock(momentId: string, token: string): Promise<void> {
    try {
      if (!(await this.lock.extend(momentId, token))) {
        this.logger.warn(`Verrou du moment ${momentId} perdu pendant la confirmation`)
      }
    } catch (error) {
      // Les transitions sont gardées en base : un verrou perdu ne fait pas créer de second clip.
      this.logger.warn(`Verrou du moment ${momentId} non prolongé : ${(error as Error).message}`)
    }
  }

  private async fail(
    clip: StoredClip,
    status: 'failed' | 'skipped',
    reason: string,
  ): Promise<ClipOutcome> {
    const shortReason = reason.slice(0, MAX_REASON_LENGTH)

    if (!(await this.store.markFailed(clip.momentId, status, shortReason))) {
      this.logger.warn(`Moment ${clip.momentId} déjà fini ailleurs : clip.failed non publié`)

      return 'already-done'
    }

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

  /**
   * Quelques essais sur place, pour qu'une coupure d'une seconde de Postgres ne perde pas
   * l'identifiant. En dernier recours, la confirmation continue : `markConfirmed` l'enregistre.
   */
  private async recordRequested(momentId: string, clipId: string, at: Date): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.store.markRequested(momentId, clipId, at)

        return
      } catch (error) {
        if (attempt >= RECORD_ATTEMPTS) {
          this.logger.error(
            `Clip ${clipId} du moment ${momentId} non enregistré, confirmation sans lui`,
            (error as Error).stack,
          )

          return
        }

        await this.clock.sleep(RECORD_RETRY_MS * attempt)
      }
    }
  }

  private async releaseLock(momentId: string, token: string): Promise<void> {
    try {
      await this.lock.release(momentId, token)
    } catch (error) {
      // Il expire tout seul : inutile de faire échouer un job déjà traité.
      this.logger.warn(`Verrou du moment ${momentId} non libéré : ${(error as Error).message}`)
    }
  }
}

/** Un autre worker crée déjà ce clip : le job est remis à plus tard, sans consommer d'essai. */
export class ClipLockedError extends Error {
  constructor(momentId: string) {
    super(`Clip du moment ${momentId} déjà en cours de création`)
    this.name = 'ClipLockedError'
  }
}

/** Twitch a peut-être créé le clip sans qu'on le sache : pas de nouvel essai. */
export class UncertainCreationError extends Error {
  constructor(detail: string, options?: ErrorOptions) {
    super(`Création du clip incertaine (${detail}) : pas de nouvel essai`, options)
    this.name = 'UncertainCreationError'
  }
}

/**
 * Erreurs de `createClip` qui garantissent qu'aucun clip n'a été créé : entrée refusée avant
 * l'appel, token du bot non obtenu, ou réponse 4xx de Twitch. Un 5xx ou un timeout, non : Twitch
 * a pu créer le clip sans que la réponse arrive.
 */
function creationRejected(error: unknown): boolean {
  if (error instanceof TwitchInputError || error instanceof TwitchAuthError) {
    return true
  }

  return error instanceof TwitchApiError && error.status < 500
}

/** Raison publiée dans `clip.failed` : le détail des erreurs internes reste dans les logs. */
function failureReason(error: unknown): string {
  if (error instanceof UncertainCreationError) {
    return error.message
  }

  if (error instanceof TwitchAuthError) {
    return isServerSide(error.status)
      ? `Service de token Twitch indisponible (${error.status})`
      : 'Token Twitch du bot refusé'
  }

  if (error instanceof TwitchApiError) {
    return `Twitch a répondu ${error.status} : ${error.message}`
  }

  if (error instanceof ClipLockedError) {
    return 'Clip toujours en cours de création par un autre worker'
  }

  return 'Erreur interne de clip-service'
}

/**
 * Les pannes passagères se retentent, y compris celles du serveur de tokens. Un refus de Twitch,
 * une erreur de configuration, un clip refusé par le contrat ou une création incertaine, non.
 */
function isRetryable(error: unknown): boolean {
  if (
    error instanceof UncertainCreationError ||
    error instanceof TwitchInputError ||
    error instanceof ZodError
  ) {
    return false
  }

  // TwitchAuthError compris : 429 ou 5xx de id.twitch.tv.
  if (error instanceof TwitchApiError) {
    return isServerSide(error.status)
  }

  // Base de données ou Redis : probablement une panne passagère.
  return true
}

function isServerSide(status: number): boolean {
  return status === 429 || status >= 500
}
