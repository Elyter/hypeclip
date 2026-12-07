import type { DetectorSettings } from '../config/detection-config'

/** Un pic dépasse à la fois le plancher absolu et la base multipliée par le coefficient. */
export function isSpike(rate: number, baseline: number, settings: DetectorSettings): boolean {
  return rate >= settings.minRate && rate >= baseline * settings.multiplier
}

/**
 * Nouvelle base de comparaison : moyenne mobile du débit. Pendant un pic elle bouge à peine, pour
 * qu'un pic ne devienne pas la normale (sinon il ne serait plus détecté la fois suivante), mais
 * elle suit quand même un changement durable d'audience.
 */
export function nextBaseline(
  baseline: number,
  rate: number,
  hot: boolean,
  settings: DetectorSettings,
): number {
  const weight = hot ? settings.baselineHotWeight : settings.baselineWeight

  return baseline + (rate - baseline) * weight
}

/** Messages par seconde : moyenne des compteurs d'une fenêtre de secondes complètes. */
export function windowRate(counts: readonly number[], windowSeconds: number): number {
  return counts.reduce((total, count) => total + count, 0) / windowSeconds
}
