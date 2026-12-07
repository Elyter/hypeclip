import { describe, expect, it } from 'vitest'

import type { DetectorSettings } from '../config/detection-config'

import { isSpike, nextBaseline, windowRate } from './detector'

const settings: DetectorSettings = {
  baselineHotWeight: 0.01,
  baselineWeight: 0.1,
  minRate: 5,
  multiplier: 3,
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
