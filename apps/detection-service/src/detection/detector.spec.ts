import { describe, expect, it } from 'vitest'

import type { DetectorSettings } from '../config/detection-config'

import { isSpike, measure, nextBaseline, windowRate } from './detector'

const settings: DetectorSettings = {
  baselineHotWeight: 0.01,
  baselineWeight: 0.1,
  minRate: 5,
  multiplier: 3,
  warmupSamples: 3,
  windowSeconds: 5,
}

describe('windowRate', () => {
  it('moyenne les compteurs sur la fenêtre', () => {
    expect(windowRate([10, 20, 0, 0, 20], 5)).toBe(10)
  })

  it('vaut 0 sans message', () => {
    expect(windowRate([0, 0, 0, 0, 0], 5)).toBe(0)
  })
})

describe('isSpike', () => {
  it('exige le plancher ET le coefficient', () => {
    expect(isSpike(20, 2, settings)).toBe(true)
    expect(isSpike(4, 0.5, settings)).toBe(false) // 8 fois la base mais sous le plancher
    expect(isSpike(10, 5, settings)).toBe(false) // au-dessus du plancher mais pas 3 fois la base
  })

  it('accepte exactement le seuil', () => {
    expect(isSpike(6, 2, { ...settings, minRate: 6 })).toBe(true)
  })

  it('refuse un débit nul, même avec un plancher et une base à 0', () => {
    expect(isSpike(0, 0, { ...settings, minRate: 0 })).toBe(false)
  })
})

describe('nextBaseline', () => {
  it('se rapproche du débit mesuré', () => {
    expect(nextBaseline(2, 12, false, settings)).toBeCloseTo(3)
  })

  it('bouge dix fois moins pendant un pic', () => {
    expect(nextBaseline(2, 42, true, settings)).toBeCloseTo(2.4)
  })

  it('reste stable quand le débit est celui de la base', () => {
    expect(nextBaseline(3, 3, false, settings)).toBe(3)
  })
})

describe('measure', () => {
  const started = { rate: 0, samples: 0, since: 100 }

  it('démarre une chaîne inconnue sans pic', () => {
    expect(measure(null, 50, 100, settings)).toEqual({ hot: false, state: started })
  })

  it('ne change rien tant que la fenêtre n est pas pleine', () => {
    const result = measure(started, 50, 104, settings)

    expect(result).toEqual({ hot: false, state: started })
  })

  it('repart de zéro quand le temps du chat revient en arrière (replay relancé)', () => {
    const result = measure({ rate: 9, samples: 40, since: 500 }, 50, 100, settings)

    expect(result.state).toEqual(started)
  })

  it('moyenne les premières mesures sans chercher de pic', () => {
    const first = measure(started, 10, 105, settings)
    const second = measure(first.state, 30, 106, settings)

    expect(first).toEqual({ hot: false, state: { rate: 10, samples: 1, since: 100 } })
    expect(second).toEqual({ hot: false, state: { rate: 20, samples: 2, since: 100 } })
  })

  it('cherche des pics une fois la chauffe terminée', () => {
    const warm = { rate: 2, samples: 3, since: 100 }

    expect(measure(warm, 40, 200, settings).hot).toBe(true)
    expect(measure(warm, 3, 200, settings).hot).toBe(false)
  })
})
