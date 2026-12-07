import { z } from 'zod'

export const DETECTION_CONFIG = Symbol('DETECTION_CONFIG')

// Les compteurs par seconde vivent 120 s (redisTtlSeconds.detectionBucket) : la fenêtre doit tenir dedans.
const MAX_WINDOW_SECONDS = 60
// Une mesure par seconde de chat : environ 30 s avant qu'une chaîne neuve puisse produire un moment.
const WARMUP_SAMPLES = 30

const envSchema = z.object({
  // ... et au moins égal à ce plancher (messages par seconde) : un chat de 0,5 msg/s qui double n'est pas un moment.
  DETECTION_MIN_RATE: z.coerce.number().positive().max(10_000).default(5),
  // Un pic est un débit au moins égal à base x ce coefficient...
  DETECTION_MULTIPLIER: z.coerce.number().gt(1).max(100).default(3),
  // Le débit est une moyenne sur les N dernières secondes complètes.
  DETECTION_WINDOW_SECONDS: z.coerce.number().int().min(1).max(MAX_WINDOW_SECONDS).default(5),
  NATS_URL: z.string().min(1).default('nats://127.0.0.1:4222'),
  // Pas de valeur par défaut : Redis exige un mot de passe, qui ne doit pas être écrit dans le code.
  REDIS_URL: z.string().min(1),
})

export interface DetectionConfig {
  natsUrl: string
  redisUrl: string
  settings: DetectorSettings
}

export interface DetectorSettings {
  /** Poids d'une mesure dans la base quand le débit est un pic : très faible, pour ne pas la gonfler. */
  baselineHotWeight: number
  /** Poids d'une mesure dans la base en temps normal (moyenne mobile, environ 60 mesures). */
  baselineWeight: number
  minRate: number
  multiplier: number
  /** Mesures sur fenêtre complète à accumuler avant de chercher des pics sur une chaîne. */
  warmupSamples: number
  windowSeconds: number
}

/** Lit la configuration depuis les variables d'environnement. Une variable vide vaut non définie. */
export function loadDetectionConfig(env: NodeJS.ProcessEnv): DetectionConfig {
  const defined = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ''),
  )
  const result = envSchema.safeParse(defined)

  if (!result.success) {
    throw new Error(`Configuration de la détection invalide :\n${z.prettifyError(result.error)}`)
  }

  return {
    natsUrl: result.data.NATS_URL,
    redisUrl: result.data.REDIS_URL,
    settings: {
      baselineHotWeight: 1 / 600,
      baselineWeight: 1 / 60,
      minRate: result.data.DETECTION_MIN_RATE,
      multiplier: result.data.DETECTION_MULTIPLIER,
      warmupSamples: WARMUP_SAMPLES,
      windowSeconds: result.data.DETECTION_WINDOW_SECONDS,
    },
  }
}
