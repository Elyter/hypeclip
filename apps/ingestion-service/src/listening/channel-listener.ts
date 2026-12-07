import type { LiveChannel } from './lease-store'

export const CHANNEL_LISTENER = Symbol('CHANNEL_LISTENER')

/** Écoute le chat de chaînes et publie leurs messages. Une implémentation par source. */
export interface ChannelListener {
  /** Erreur qui a arrêté une écoute. La santé la remonte. */
  failure(): Error | undefined
  /** Commence à écouter. Ne bloque pas : l'écoute tourne en arrière-plan. */
  start(channel: LiveChannel): void
  /** Arrête l'écoute d'une chaîne et attend sa fin. Sans effet si elle n'est pas écoutée. */
  stop(channelId: string): Promise<void>
}
