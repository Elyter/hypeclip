import { type KeyObject } from 'node:crypto'

import { decodePem, loadPublicKey } from './auth/tokens'

const DEFAULT_PORT = 3000
// Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_NATS_URL = 'nats://127.0.0.1:4222'
// Le front en dev (Vite).
const DEFAULT_CORS_ORIGINS = ['http://localhost:5173']

export interface GatewayConfig {
  corsOrigins: string[]
  host: string
  /** Absente : la gateway démarre, mais toute route protégée répond 401. */
  jwtPublicKey: KeyObject | undefined
  natsUrl: string
  port: number
}

/** Lit la configuration de la gateway. Lève une erreur si une valeur fournie est invalide. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  // Une variable par service : PORT serait partagé par tous les services lancés depuis le même shell.
  const port = Number.parseInt(env.GATEWAY_PORT ?? '', 10) || DEFAULT_PORT
  const publicKey = env.JWT_PUBLIC_KEY?.trim()
  const corsOrigins = env.GATEWAY_CORS_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  return {
    corsOrigins: corsOrigins?.length ? corsOrigins : DEFAULT_CORS_ORIGINS,
    host: env.HOST?.trim() || DEFAULT_HOST,
    // Une clé fournie mais invalide (clé privée, RSA trop court) empêche le démarrage.
    jwtPublicKey: publicKey ? loadPublicKey(decodePem(publicKey)) : undefined,
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    port,
  }
}
