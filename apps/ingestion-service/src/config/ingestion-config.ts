import { randomUUID } from 'node:crypto'
import { z } from 'zod'

export const INGESTION_CONFIG = Symbol('INGESTION_CONFIG')

const envSchema = z
  .object({
    // `replay` rejoue un fichier ; `twitch` écoute le vrai chat des chaînes en live (channels:live).
    CHAT_SOURCE: z.enum(['replay', 'twitch']).optional(),
    // Nom de l'instance dans les clés Redis. Aléatoire par défaut : un redémarrage est une nouvelle
    // instance, et l'ancienne perd ses baux d'elle-même au bout de 10 s.
    INGESTION_INSTANCE_ID: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
    NATS_URL: z.string().min(1).default('nats://127.0.0.1:4222'),
    // Les baux et la liste des instances sont dans Redis : obligatoire dès qu'il y a une source.
    REDIS_URL: z.string().min(1).optional(),
    // Nom d'un fichier de replays/ sans extension. Le motif interdit tout chemin ('..', '/').
    REPLAY_SCENARIO: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .default('spike'),
    // 1 = vitesse réelle, 10 = dix fois plus vite. Pas en dessous de 1 : la détection compte les
    // messages dans le temps du chat, et ses clés Redis (compteurs 120 s, cooldown 90 s) expirent à
    // l'heure réelle. Un chat plus lent que l'horloge les ferait expirer avant la fin de leur fenêtre.
    REPLAY_SPEED: z.coerce.number().min(1).max(1000).default(1),
  })
  .refine((env) => env.CHAT_SOURCE === undefined || env.REDIS_URL !== undefined, {
    message: 'REDIS_URL est obligatoire quand CHAT_SOURCE est défini (baux des chaînes)',
    path: ['REDIS_URL'],
  })

export interface IngestionConfig {
  chatSource: 'replay' | 'twitch' | undefined
  instanceId: string
  natsUrl: string
  redisUrl: string | undefined
  replayScenario: string
  replaySpeed: number
}

/** Lit la configuration depuis les variables d'environnement. Une variable vide vaut non définie. */
export function loadIngestionConfig(env: NodeJS.ProcessEnv): IngestionConfig {
  const defined = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ''),
  )
  const result = envSchema.safeParse(defined)

  if (!result.success) {
    throw new Error(`Configuration de l'ingestion invalide :\n${z.prettifyError(result.error)}`)
  }

  return {
    chatSource: result.data.CHAT_SOURCE,
    instanceId: result.data.INGESTION_INSTANCE_ID ?? `ing-${randomUUID()}`,
    natsUrl: result.data.NATS_URL,
    redisUrl: result.data.REDIS_URL,
    replayScenario: result.data.REPLAY_SCENARIO,
    replaySpeed: result.data.REPLAY_SPEED,
  }
}
