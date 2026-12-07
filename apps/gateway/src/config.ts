import { loadPublicKey, readPemsFromEnv } from '@hypeclip/auth'
import { type KeyObject } from 'node:crypto'

const DEFAULT_PORT = 3000
// Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_NATS_URL = 'nats://127.0.0.1:4222'
// Le front en dev (Vite).
const DEFAULT_FRONT_URL = 'http://localhost:5173'

export interface GatewayConfig {
  /** Origines autorisées en CORS : par défaut, celle de `frontUrl`, qui doit toujours en faire partie. */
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
  /** Sert Swagger sur /docs et /docs-json. */
  swagger: boolean
  /** Connexion avec Twitch (US1) : l'identifiant public de l'app, jamais son secret. */
  twitch: { clientId: string; redirectUri: string }
}

/**
 * Lit la configuration de la gateway. Lève une erreur, et la gateway ne démarre pas, si
 * JWT_PUBLIC_KEY manque ou contient une clé invalide (clé privée, RSA de moins de 2048 bits), si
 * TWITCH_CLIENT_ID ou TWITCH_REDIRECT_URI manque, ou si GATEWAY_CORS_ORIGINS n'autorise pas
 * l'origine de FRONT_URL.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  // Une variable par service : PORT serait partagé par tous les services lancés depuis le même shell.
  const port = Number.parseInt(env.GATEWAY_PORT ?? '', 10) || DEFAULT_PORT
  const frontUrl = httpUrl('FRONT_URL', env.FRONT_URL?.trim() || DEFAULT_FRONT_URL)

  return {
    corsOrigins: readCorsOrigins(env, frontUrl),
    frontUrl,
    host: env.HOST?.trim() || DEFAULT_HOST,
    jwtPublicKeys: readPemsFromEnv('JWT_PUBLIC_KEY', env).map((pem) => loadPublicKey(pem)),
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    port,
    swagger: readSwagger(env),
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

/**
 * GATEWAY_CORS_ORIGINS, séparées par des virgules. Par défaut, l'origine de FRONT_URL. Le front doit
 * pouvoir appeler `POST /auth/refresh` juste après la connexion : une liste qui l'oublie empêche la
 * gateway de démarrer, plutôt que de laisser le visiteur déconnecté sans aucun log.
 */
function readCorsOrigins(env: NodeJS.ProcessEnv, frontUrl: string): string[] {
  const frontOrigin = new URL(frontUrl).origin
  const origins = env.GATEWAY_CORS_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  if (!origins?.length) {
    return [frontOrigin]
  }

  if (!origins.includes(frontOrigin)) {
    throw new Error(
      `GATEWAY_CORS_ORIGINS doit contenir l'origine de FRONT_URL (${frontOrigin}), sinon le front ` +
        'ne peut pas renouveler la session (docs/gateway.md)',
    )
  }

  return origins
}

/**
 * GATEWAY_SWAGGER=true|false. Par défaut, Swagger est servi hors production et masqué en
 * production (NODE_ENV=production, comme dans l'image Docker) : il décrit toute l'API, sans token
 * ni limite de débit. Une autre valeur empêche la gateway de démarrer, plutôt que de deviner.
 */
function readSwagger(env: NodeJS.ProcessEnv): boolean {
  const value = env.GATEWAY_SWAGGER?.trim().toLowerCase()

  if (!value) {
    return env.NODE_ENV !== 'production'
  }

  if (value !== 'true' && value !== 'false') {
    throw new Error(`GATEWAY_SWAGGER doit valoir true ou false, pas « ${value} »`)
  }

  return value === 'true'
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim()

  if (!value) {
    throw new Error(`${name} manquante (docs/auth.md)`)
  }

  return value
}
