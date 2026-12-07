import { segment } from './segment.js'

function epochSecondSegment(epochSecond: number): string {
  if (!Number.isFinite(epochSecond) || epochSecond < 0) {
    throw new TypeError(`Seconde Unix invalide : ${epochSecond}`)
  }

  return String(Math.trunc(epochSecond))
}

/**
 * Toutes les clés Redis de Hypeclip. Aucun service ne construit une clé à la main :
 * il passe par une de ces fonctions. Le détail (type, TTL, propriétaire) est dans docs/redis.md.
 *
 * Convention : `domaine:ressource[:identifiant]`, en minuscules, séparé par ':'.
 * BullMQ garde son propre préfixe (`bull`), voir `bullPrefix`.
 */
export const redisKeys = {
  auth: {
    /** Jeton révoqué (déconnexion) : la clé existe tant que le jeton aurait pu être valide. */
    revokedToken: (jti: string) => `auth:revoked:${segment(jti)}`,
  },
  cache: {
    /** Chaînes surveillées, copie de la base pour ne pas la solliciter à chaque lecture. */
    watchedChannels: () => 'cache:channels:watched',
  },
  channels: {
    /** Ensemble des identifiants de chaînes actuellement en live. */
    live: () => 'channels:live',
    /** Login de chaque chaîne en live (hash identifiant -> login) : l'écoute du chat en a besoin. */
    liveLogins: () => 'channels:live:logins',
  },
  clip: {
    /** Verrou posé pendant la création du clip d'un moment, pour qu'un job rejoué n'en crée pas deux. */
    creationLock: (momentId: string) => `clip:lock:${segment(momentId)}`,
  },
  detection: {
    /** Moyenne de messages par seconde d'une chaîne, base de comparaison d'un pic. */
    baseline: (channelId: string) => `detection:baseline:${segment(channelId)}`,
    /** Compteur de messages d'une chaîne pour une seconde donnée (secondes Unix). */
    bucket: (channelId: string, epochSecond: number) =>
      `detection:bucket:${segment(channelId)}:${epochSecondSegment(epochSecond)}`,
    /** Présente tant qu'un moment a été déclenché récemment : empêche les doublons. */
    cooldown: (channelId: string) => `detection:cooldown:${segment(channelId)}`,
    /** Réglage de sensibilité du streamer, lu à chaque calcul. */
    sensitivity: (channelId: string) => `detection:sensitivity:${segment(channelId)}`,
  },
  ingestion: {
    /** Signal de vie d'une instance d'ingestion. */
    instance: (instanceId: string) => `ingestion:instance:${segment(instanceId)}`,
    /** Ensemble des instances d'ingestion connues. */
    instances: () => 'ingestion:instances',
    /** Instance d'ingestion qui écoute actuellement la chaîne (bail à durée limitée). */
    lease: (channelId: string) => `ingestion:lease:${segment(channelId)}`,
  },
} as const

/** Préfixe des clés BullMQ, à passer à chaque Queue et Worker. */
export function bullPrefix(): string {
  return 'bull'
}
