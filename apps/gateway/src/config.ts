import { loadPublicKey, readPemsFromEnv } from '@hypeclip/auth'
import { type KeyObject } from 'node:crypto'

const DEFAULT_PORT = 3000
// Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_NATS_URL = 'nats://127.0.0.1:4222'
// Le front en dev (Vite).
const DEFAULT_CORS_ORIGINS = ['http://localhost:5173']
const DEFAULT_FRONT_URL = 'http://localhost:5173'

export interface GatewayConfig {
  corsOrigins: string[]
  /** Où renvoyer le visiteur après la connexion avec Twitch (le front). */
  frontUrl: string
  host: string
  /**
   * Clés publiques RS256 de user-service : une seule en temps normal, la nouvelle et l'ancienne
   * pendant une rotation (`JWT_PUBLIC_KEY=<nouvelle>,<ancienne>`, docs/auth.md).
   */
  jwtPublicKeys: KeyObject[]
  natsUrl: string
  port: number
  /** Connexion avec Twitch (US1) : l'identifiant public de l'app, jamais son secret. */
  twitch: { clientId: string; redirectUri: string }
}

/**
 * Lit la configuration de la gateway. Lève une erreur, et la gateway ne démarre pas, si
 * JWT_PUBLIC_KEY manque ou contient une clé invalide (clé privée, RSA de moins de 2048 bits), ou
 * si TWITCH_CLIENT_ID ou TWITCH_REDIRECT_URI manque.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  // Une variable par service : PORT serait partagé par tous les services lancés depuis le même shell.
  const port = Number.parseInt(env.GATEWAY_PORT ?? '', 10) || DEFAULT_PORT
  const corsOrigins = env.GATEWAY_CORS_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  return {
    corsOrigins: corsOrigins?.length ? corsOrigins : DEFAULT_CORS_ORIGINS,
    frontUrl: httpUrl('FRONT_URL', env.FRONT_URL?.trim() || DEFAULT_FRONT_URL),
    host: env.HOST?.trim() || DEFAULT_HOST,
    jwtPublicKeys: readPemsFromEnv('JWT_PUBLIC_KEY', env).map((pem) => loadPublicKey(pem)),
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    port,
    twitch: {
      clientId: required(env, 'TWITCH_CLIENT_ID'),
      redirectUri: httpUrl('TWITCH_REDIRECT_URI', required(env, 'TWITCH_REDIRECT_URI')),
    },
  }
}

function httpUrl(name: string, value: string): string {
  const protocol = URL.parse(value)?.protocol

  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`${name} doit être une URL http(s) (docs/auth.md)`)
  }

  return value
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim()

  if (!value) {
    throw new Error(`${name} manquante (docs/auth.md)`)
  }

  return value
}
