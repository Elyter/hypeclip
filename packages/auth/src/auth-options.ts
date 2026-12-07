import { type KeyObject } from 'node:crypto'

/** Jeton d'injection des options d'AuthModule. */
export const AUTH_OPTIONS = Symbol('AUTH_OPTIONS')

export interface AuthOptions {
  /**
   * Clés publiques RS256 de `user-service`, chargées avec loadPublicKey. Une seule en temps normal ;
   * la nouvelle et l'ancienne pendant une rotation. Le `kid` du token désigne la clé à utiliser.
   */
  publicKeys: readonly KeyObject[]
}
