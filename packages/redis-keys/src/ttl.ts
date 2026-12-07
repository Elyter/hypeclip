/** Durées de vie des clés, en secondes. Voir docs/redis.md pour la justification de chacune. */
export const redisTtlSeconds = {
  /** Verrou de création d'un clip, plus long que la confirmation (60 s). */
  clipCreationLock: 90,
  /** Compteur par seconde : assez pour calculer la fenêtre de détection puis disparaître. */
  detectionBucket: 120,
  /** Anti-doublon : deux pics à moins de 90 s sur une chaîne ne font qu'un moment. */
  detectionCooldown: 90,
  /** Signal de vie d'une instance, même ordre de grandeur que le bail. */
  ingestionInstance: 10,
  /** Bail d'une chaîne : une instance arrêtée la perd vite, les autres la reprennent. */
  ingestionLease: 10,
  /** Les chaînes retirées ne sont plus écoutées au bout de 60 s au plus. */
  watchedChannelsCache: 60,
} as const
