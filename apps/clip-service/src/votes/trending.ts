import type { Clip } from '@hypeclip/contracts'

/** Seuls les clips confirmés depuis 7 jours peuvent être tendance. */
export const TRENDING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/** Au plus, les 1000 clips les plus récents de la fenêtre sont classés. */
export const TRENDING_CANDIDATES = 1000

const AGE_OFFSET_HOURS = 2
const GRAVITY = 1.5

/** Les clips du plus tendance au moins tendance ; à égalité, le plus récent d'abord. */
export function rankTrending<T extends Clip & { score: number }>(
  clips: T[],
  now: Date,
  limit: number,
): T[] {
  const weighted = clips.map((clip) => ({
    clip,
    confirmedAt: Date.parse(clip.confirmedAt),
    weight: trendWeight(clip.score, now.getTime() - Date.parse(clip.confirmedAt)),
  }))

  return weighted
    .toSorted((a, b) => b.weight - a.weight || b.confirmedAt - a.confirmedAt)
    .slice(0, limit)
    .map(({ clip }) => clip)
}

/**
 * Poids d'un clip dans la tendance : ses votes divisés par (âge en heures + 2)^1.5. Un clip
 * récent passe devant un clip ancien qui a plus de votes, puis retombe en vieillissant. Le
 * décalage de 2 h évite qu'un clip d'une minute avec un seul vote écrase tous les autres.
 *
 * Un score négatif n'est pas divisé par l'âge, qui en inverserait le sens (un vieux clip très mal
 * noté passerait devant un clip récent un peu mal noté) : ces clips restent sous les autres,
 * classés par score.
 */
export function trendWeight(score: number, ageMs: number): number {
  if (score < 0) {
    return score
  }

  const ageHours = Math.max(0, ageMs) / 3_600_000

  return score / (ageHours + AGE_OFFSET_HOURS) ** GRAVITY
}
