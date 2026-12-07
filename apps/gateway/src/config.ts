import { loadPublicKey, readPemsFromEnv } from '@hypeclip/auth'
import { type KeyObject } from 'node:crypto'

const DEFAULT_PORT = 3000
// Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_NATS_URL = 'nats://127.0.0.1:4222'
// Le front en dev (Vite).
const DEFAULT_CORS_ORIGINS = ['http://localhost:5173']

export interface GatewayConfig {
  corsOrigins: string[]
  host: string
  /**
   * Clés publiques RS256 de user-service : une seule en temps normal, la nouvelle et l'ancienne
   * pendant une rotation (`JWT_PUBLIC_KEY=<nouvelle>,<ancienne>`, docs/auth.md).
   */
  jwtPublicKeys: KeyObject[]
  natsUrl: string
  port: number
}

/**
 * Lit la configuration de la gateway. Lève une erreur, et la gateway ne démarre pas, si
 * JWT_PUBLIC_KEY manque ou contient une clé invalide (clé privée, RSA de moins de 2048 bits).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  // Une variable par service : PORT serait partagé par tous les services lancés depuis le même shell.
  const port = Number.parseInt(env.GATEWAY_PORT ?? '', 10) || DEFAULT_PORT
  const corsOrigins = env.GATEWAY_CORS_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  return {
    corsOrigins: corsOrigins?.length ? corsOrigins : DEFAULT_CORS_ORIGINS,
    host: env.HOST?.trim() || DEFAULT_HOST,
    jwtPublicKeys: readPemsFromEnv('JWT_PUBLIC_KEY', env).map((pem) => loadPublicKey(pem)),
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    port,
  }
}
