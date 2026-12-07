import type { BaselineState } from './detector'

export const DETECTION_STORE = Symbol('DETECTION_STORE')

/** État de la détection, partagé entre les instances. L'implémentation réelle est dans Redis. */
export interface DetectionStore {
  /**
   * Pose le cooldown d'une chaîne, sauf s'il court encore. Vrai si le moment peut être créé.
   * `eventMs` est la date du message (temps du chat) : le cooldown se mesure dans le temps du chat,
   * pas dans celui de l'horloge.
   */
  acquireCooldown(channelId: string, eventMs: number): Promise<boolean>
  /** Compteurs des secondes `fromSecond` à `toSecond` incluses, 0 pour une seconde sans message. */
  bucketCounts(channelId: string, fromSecond: number, toSecond: number): Promise<number[]>
  /** Compte un message dans sa seconde et renvoie le total de cette seconde. */
  incrementBucket(channelId: string, second: number): Promise<number>
  /**
   * Lit l'état de la chaîne (null si inconnu), calcule le suivant avec `compute`, l'écrit, et
   * renvoie le résultat de `compute`. Atomique : si une autre instance écrit entre la lecture et
   * l'écriture, `compute` est rejoué sur l'état à jour. Aucune mise à jour n'est perdue.
   */
  updateBaseline<T extends { state: BaselineState }>(
    channelId: string,
    compute: (current: BaselineState | null) => T,
  ): Promise<T>
}
