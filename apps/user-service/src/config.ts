import { loadPrivateKey, readPemFromEnv } from '@hypeclip/auth'
import { type KeyObject } from 'node:crypto'

const DEFAULT_PORT = 3010
// Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_NATS_URL = 'nats://127.0.0.1:4222'

/** Jeton d'injection de la configuration. */
export const USER_SERVICE_CONFIG = Symbol('USER_SERVICE_CONFIG')

export interface UserServiceConfig {
  /** Connexion du rôle identity_svc, avec `?schema=identity`. */
  databaseUrl: string
  host: string
  /** Clé privée RS256 : ne quitte jamais user-service. */
  jwtPrivateKey: KeyObject
  natsUrl: string
  port: number
}

/** Lit la configuration dans l'environnement et échoue au démarrage s'il manque un secret. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): UserServiceConfig {
  const databaseUrl = env.DATABASE_URL?.trim()

  if (!databaseUrl) {
    throw new Error('DATABASE_URL manquante (docs/auth.md)')
  }

  return {
    databaseUrl,
    host: env.HOST?.trim() || DEFAULT_HOST,
    jwtPrivateKey: loadPrivateKey(readPemFromEnv('JWT_PRIVATE_KEY', env)),
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    // Une variable par service : PORT serait partagé par tous les services lancés depuis le même shell.
    port: Number.parseInt(env.USER_SERVICE_PORT ?? '', 10) || DEFAULT_PORT,
  }
}
