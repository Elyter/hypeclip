import { loadPrivateKey, readPemFromEnv } from '@hypeclip/auth'
import { type KeyObject } from 'node:crypto'

const DEFAULT_PORT = 3010
// Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_NATS_URL = 'nats://127.0.0.1:4222'

/** Jeton d'injection de la configuration. */
export const USER_SERVICE_CONFIG = Symbol('USER_SERVICE_CONFIG')

export interface TwitchOAuthConfig {
  clientId: string
  clientSecret: string
  /** URL de retour déclarée dans la console Twitch : le callback de la gateway. */
  redirectUri: string
}

export interface UserServiceConfig {
  /** Connexion du rôle identity_svc, avec `?schema=identity`. */
  databaseUrl: string
  host: string
  /** Clé privée RS256 : ne quitte jamais user-service. */
  jwtPrivateKey: KeyObject
  natsUrl: string
  port: number
  /** App Twitch qui sert à la connexion des utilisateurs (US1). Le secret ne quitte pas ce service. */
  twitch: TwitchOAuthConfig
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
    twitch: {
      clientId: requireEnv(env, 'TWITCH_CLIENT_ID'),
      clientSecret: requireEnv(env, 'TWITCH_CLIENT_SECRET'),
      redirectUri: requireHttpUrl(env, 'TWITCH_REDIRECT_URI'),
    },
  }
}

function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim()

  if (!value) {
    throw new Error(`${name} manquante (docs/auth.md)`)
  }

  return value
}

function requireHttpUrl(env: NodeJS.ProcessEnv, name: string): string {
  const value = requireEnv(env, name)
  const protocol = URL.parse(value)?.protocol

  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`${name} doit être une URL http(s) (docs/auth.md)`)
  }

  return value
}
