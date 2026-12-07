import type { ChatMessageReceived } from '@hypeclip/contracts'

import { setTimeout as sleep } from 'node:timers/promises'

import type { ReplayScenario } from './replay-file'

/** Horloge injectable : les tests la remplacent par une horloge virtuelle, sans attente réelle. */
export interface ReplayClock {
  now(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

// Au-delà de 2^31 - 1 ms, un timer Node se déclenche tout de suite : on découpe les longues attentes.
const MAX_TIMER_MS = 2 ** 31 - 1

export const systemClock: ReplayClock = {
  now: () => Date.now(),
  sleep: async (ms, signal) => {
    let remaining = ms

    do {
      const chunk = Math.min(remaining, MAX_TIMER_MS)

      await sleep(chunk, undefined, { signal })
      remaining -= chunk
    } while (remaining > 0)
  },
}

export interface PlayReplayOptions {
  clock?: ReplayClock
  onMessage: (message: ChatMessageReceived) => Promise<void> | void
  scenario: ReplayScenario
  scenarioName: string
  signal?: AbortSignal
  /** 1 = vitesse réelle, 10 = dix fois plus vite. */
  speed: number
}

// Sans attente (vitesse très élevée), on rend la main à la boucle d'événements de temps en temps
// pour ne pas bloquer le service (santé, arrêt) pendant tout le replay.
const YIELD_EVERY = 200

/**
 * Rejoue les messages du scénario, en les espaçant comme à l'enregistrement divisé par `speed`.
 * Les horaires sont calculés depuis le départ, pas depuis le message précédent : pas de dérive.
 *
 * `sentAt` suit le temps enregistré (départ + offset), pas l'horloge réelle : à vitesse x10,
 * dix minutes de chat portent des dates sur dix minutes alors que le replay dure une minute.
 * La détection compte donc les mêmes messages par seconde qu'à vitesse réelle.
 *
 * Retourne le nombre de messages envoyés (moins que le scénario si `signal` est annulé).
 */
export async function playReplay(options: PlayReplayOptions): Promise<number> {
  const { clock = systemClock, onMessage, scenario, scenarioName, signal, speed } = options
  const startedAt = clock.now()
  let sent = 0

  for (const [index, message] of scenario.messages.entries()) {
    if (signal?.aborted) {
      break
    }

    const delay = startedAt + message.offsetMs / speed - clock.now()

    try {
      if (delay > 0) {
        await clock.sleep(delay, signal)
      } else if (index % YIELD_EVERY === 0) {
        await clock.sleep(0, signal)
      }
    } catch (error) {
      if (signal?.aborted) {
        break
      }

      throw error
    }

    await onMessage({
      authorId: message.authorId,
      channelId: scenario.channelId,
      channelLogin: scenario.channelLogin,
      // Le démarrage dans l'identifiant : relancer le même scénario ne rejoue pas les mêmes ids.
      messageId: `${scenarioName}-${startedAt}-${index}`,
      sentAt: new Date(startedAt + message.offsetMs).toISOString(),
      text: message.text,
    })
    sent += 1
  }

  return sent
}
