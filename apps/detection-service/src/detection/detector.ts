import type { DetectorSettings } from '../config/detection-config'

/**
 * Ce que la détection sait d'une chaîne. `since` est la seconde (temps du chat) de la toute
 * première mesure : tant qu'une fenêtre entière n'a pas pu se remplir, le débit mesuré est faux.
 */
export interface BaselineState {
  /** Messages par seconde en temps normal. */
  rate: number
  /** Mesures faites sur une fenêtre complète. */
  samples: number
  since: number
}

export interface Measurement {
  /** Vrai si cette mesure est un pic, à comparer à la base d'avant la mesure. */
  hot: boolean
  state: BaselineState
}

/** Un pic dépasse à la fois le plancher absolu et la base multipliée par le coefficient. */
export function isSpike(rate: number, baseline: number, settings: DetectorSettings): boolean {
  return rate > 0 && rate >= settings.minRate && rate >= baseline * settings.multiplier
}

/**
 * Applique une mesure (`rate` à la seconde `second`) à l'état de la chaîne.
 *
 * - Première mesure, ou temps du chat revenu en arrière (replay relancé) : on repart de zéro.
 * - Fenêtre pas encore pleine : l'état ne change pas, le débit mesuré serait trop bas.
 * - Chauffe : la base est la moyenne des premières mesures, et aucun pic n'est cherché. Sans ça,
 *   une chaîne déjà active mais jamais vue (ou dont Redis a perdu les clés) aurait une base à 0
 *   et chaque mesure ressemblerait à un pic.
 * - Ensuite : pic ou non, la base suit le débit (voir `nextBaseline`).
 */
export function measure(
  state: BaselineState | null,
  rate: number,
  second: number,
  settings: DetectorSettings,
): Measurement {
  if (state === null || second < state.since) {
    return { hot: false, state: { rate: 0, samples: 0, since: second } }
  }

  if (second - state.since < settings.windowSeconds) {
    return { hot: false, state }
  }

  const samples = state.samples + 1

  if (state.samples < settings.warmupSamples) {
    const average = state.samples === 0 ? rate : state.rate + (rate - state.rate) / samples

    return { hot: false, state: { rate: average, samples, since: state.since } }
  }

  const hot = isSpike(rate, state.rate, settings)

  return {
    hot,
    state: { rate: nextBaseline(state.rate, rate, hot, settings), samples, since: state.since },
  }
}

/**
 * Nouvelle base de comparaison : moyenne mobile du débit. Pendant un pic elle bouge dix fois moins,
 * pour qu'un pic ne devienne pas la normale (sinon il ne serait plus détecté la fois suivante),
 * mais elle suit quand même un changement durable d'audience.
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
