import type { ChatMessageReceived, MomentDetected } from '@hypeclip/contracts'

import { Inject, Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { DETECTION_CONFIG, type DetectionConfig } from '../config/detection-config'
import { DETECTION_STORE, type DetectionStore } from './detection-store'
import { isSpike, nextBaseline, windowRate } from './detector'

/**
 * Repère les pics de chat. Le temps est celui des messages (`sentAt`), pas l'horloge de la
 * machine : un replay accéléré donne le même résultat qu'un replay en temps réel.
 *
 * La mesure se fait une fois par seconde de chat, au premier message d'une nouvelle seconde :
 * elle porte sur les secondes complètes qui précèdent. Aucun état en mémoire, donc plusieurs
 * instances peuvent traiter la même chaîne.
 */
@Injectable()
export class DetectionService {
  constructor(
    @Inject(DETECTION_CONFIG) private readonly config: DetectionConfig,
    @Inject(DETECTION_STORE) private readonly store: DetectionStore,
  ) {}

  /** Compte le message. Renvoie le moment à publier si ce message révèle un pic, sinon undefined. */
  async handle(message: ChatMessageReceived): Promise<MomentDetected | undefined> {
    const { settings } = this.config
    const sentMs = Date.parse(message.sentAt)
    const second = Math.floor(sentMs / 1000)

    const count = await this.store.incrementBucket(message.channelId, second)

    // Seul le premier message d'une seconde déclenche une mesure : une par seconde et par chaîne.
    if (count !== 1) {
      return undefined
    }

    const counts = await this.store.bucketCounts(
      message.channelId,
      second - settings.windowSeconds,
      second - 1,
    )
    const rate = windowRate(counts, settings.windowSeconds)
    const baseline = await this.store.getBaseline(message.channelId)

    // Première mesure de la chaîne : elle sert de point de départ, sans pouvoir être un pic.
    if (baseline === null) {
      await this.store.setBaseline(message.channelId, rate)

      return undefined
    }

    const hot = isSpike(rate, baseline, settings)

    await this.store.setBaseline(message.channelId, nextBaseline(baseline, rate, hot, settings))

    if (!hot || !(await this.store.acquireCooldown(message.channelId, sentMs))) {
      return undefined
    }

    return {
      baselineRate: baseline,
      channelId: message.channelId,
      channelLogin: message.channelLogin,
      detectedAt: message.sentAt,
      momentId: randomUUID(),
      peakRate: rate,
    }
  }
}
