/** Une chaîne en live, avec le login dont l'écoute du chat a besoin. */
export interface LiveChannel {
  id: string
  login: string
}

export const LEASE_STORE = Symbol('LEASE_STORE')

/**
 * Ce que la coordination demande à Redis. Une interface pour tester avec plusieurs instances
 * simulées et une horloge virtuelle, sans serveur.
 */
export interface LeaseStore {
  /** Prend le bail d'une chaîne libre. Vrai si cette instance en est maintenant titulaire. */
  acquire(channelId: string, instanceId: string): Promise<boolean>
  /** Instances dont le signal de vie n'a pas expiré. Les autres sont retirées de la liste. */
  aliveInstances(): Promise<string[]>
  /** Signale que l'instance est vivante (expire seule si elle s'arrête). */
  heartbeat(instanceId: string): Promise<void>
  /** Retire l'instance de la liste, à l'arrêt propre. */
  leave(instanceId: string): Promise<void>
  /** Titulaire actuel du bail de chaque chaîne (`undefined` : libre). */
  owners(channelIds: string[]): Promise<Map<string, string | undefined>>
  /** Rend le bail, seulement si l'instance en est titulaire. */
  release(channelId: string, instanceId: string): Promise<void>
  /** Prolonge le bail, seulement si l'instance en est encore titulaire. Faux : il est perdu. */
  renew(channelId: string, instanceId: string): Promise<boolean>
}
