import { type KeyObject } from 'node:crypto'

/** Jeton d'injection des options d'AuthModule. */
export const AUTH_OPTIONS = Symbol('AUTH_OPTIONS')

export interface AuthOptions {
  /** Clé publique RS256 de `user-service`, chargée avec loadPublicKey. */
  publicKey: KeyObject
}
