export const DETECTION_STORE = Symbol('DETECTION_STORE')

/** État de la détection, partagé entre les instances. L'implémentation réelle est dans Redis. */
export interface DetectionStore {
  /**
   * Pose le cooldown d'une chaîne, sauf s'il court encore. Vrai si le moment peut être créé.
   * `eventMs` est la date du message (temps du chat) : un replay accéléré fait avancer le temps
   * du chat plus vite que l'horloge, et le cooldown se mesure dans le temps du chat.
   */
  acquireCooldown(channelId: string, eventMs: number): Promise<boolean>
  /** Compteurs des secondes `fromSecond` à `toSecond` incluses, 0 pour une seconde sans message. */
  bucketCounts(channelId: string, fromSecond: number, toSecond: number): Promise<number[]>
  /** Base de comparaison de la chaîne, null tant qu'elle n'a jamais été mesurée. */
  getBaseline(channelId: string): Promise<null | number>
  /** Compte un message dans sa seconde et renvoie le total de cette seconde. */
  incrementBucket(channelId: string, second: number): Promise<number>
  setBaseline(channelId: string, value: number): Promise<void>
}
