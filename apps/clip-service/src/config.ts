import { z } from 'zod'

/** Jeton d'injection de la configuration. */
export const CLIP_SERVICE_CONFIG = Symbol('CLIP_SERVICE_CONFIG')

const envSchema = z.object({
  // Une variable par service : PORT serait partagé par tous les services lancés depuis le même shell.
  CLIP_SERVICE_PORT: z.coerce.number().int().min(1).max(65_535).default(3040),
  // Connexion du rôle clip_svc, avec `?schema=clip`.
  DATABASE_URL: z.string().min(1),
  // Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
  HOST: z.string().min(1).default('127.0.0.1'),
  NATS_URL: z.string().min(1).default('nats://127.0.0.1:4222'),
  // Pas de valeur par défaut pour les secrets : ils ne doivent pas être écrits dans le code.
  REDIS_URL: z.string().min(1),
  // TWITCH_BOT_* : app Twitch du bot qui crée les clips, distincte de celle de la connexion, dont
  // le secret ne quitte pas user-service (docs/auth.md).
  TWITCH_BOT_CLIENT_ID: z.string().min(1),
  TWITCH_BOT_CLIENT_SECRET: z.string().min(1),
  TWITCH_BOT_REFRESH_TOKEN: z.string().min(1),
})

export interface ClipServiceConfig {
  databaseUrl: string
  host: string
  natsUrl: string
  port: number
  redisUrl: string
  twitch: { clientId: string; clientSecret: string; refreshToken: string }
}

/** Lit la configuration dans l'environnement et échoue au démarrage s'il manque un secret. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ClipServiceConfig {
  const defined = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ''),
  )
  const result = envSchema.safeParse(defined)

  if (!result.success) {
    // Seuls les noms des variables en cause sont affichés, jamais leurs valeurs.
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))]

    throw new Error(`Configuration de clip-service invalide : ${names.join(', ')} (docs/clips.md)`)
  }

  const data = result.data

  return {
    databaseUrl: data.DATABASE_URL,
    host: data.HOST,
    natsUrl: data.NATS_URL,
    port: data.CLIP_SERVICE_PORT,
    redisUrl: data.REDIS_URL,
    twitch: {
      clientId: data.TWITCH_BOT_CLIENT_ID,
      clientSecret: data.TWITCH_BOT_CLIENT_SECRET,
      refreshToken: data.TWITCH_BOT_REFRESH_TOKEN,
    },
  }
}
