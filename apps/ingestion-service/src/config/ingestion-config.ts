import { z } from 'zod'

export const INGESTION_CONFIG = Symbol('INGESTION_CONFIG')

const envSchema = z.object({
  // Une seule source pour l'instant ; la lecture du chat Twitch (US5) s'ajoutera ici.
  CHAT_SOURCE: z.enum(['replay']).optional(),
  NATS_URL: z.string().min(1).default('nats://127.0.0.1:4222'),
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

export interface IngestionConfig {
  chatSource: 'replay' | undefined
  natsUrl: string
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
    natsUrl: result.data.NATS_URL,
    replayScenario: result.data.REPLAY_SCENARIO,
    replaySpeed: result.data.REPLAY_SPEED,
  }
}
