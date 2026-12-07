import { beforeAll, describe, expect, it } from 'vitest'

import type { ReplayMessage, ReplayScenario } from './replay-file'

import { loadReplay } from './replay-file'

/**
 * Ces tests décrivent ce que chaque scénario fourni doit contenir. La détection (US6) s'appuie
 * dessus : si on régénère les fichiers avec scripts/generate-replays.mjs, ils doivent rester vrais.
 */

/** Textes de hype de scripts/generate-replays.mjs. */
const HYPE_TEXTS = new Set([
  '🔥🔥🔥',
  'CLIP IT',
  'INSANE',
  'KEKW',
  'LETS GOOOO',
  'NO WAY',
  'OMEGALUL',
  'POG',
  'PogChamp',
  'POGGERS',
  'WTF',
])

/** Débit de la fenêtre de `window` secondes la plus chargée, par pas d'une seconde. */
function peakRate(messages: ReplayMessage[], window: number, from = 0, to = 600): number {
  let peak = 0

  for (let start = from; start + window <= to; start += 1) {
    peak = Math.max(peak, rate(messages, start, start + window))
  }

  return peak
}

/** Messages par seconde sur [from, to[ (en secondes depuis le début). */
function rate(messages: ReplayMessage[], from: number, to: number): number {
  const count = messages.filter(
    (message) => message.offsetMs >= from * 1000 && message.offsetMs < to * 1000,
  ).length

  return count / (to - from)
}

describe('scénarios fournis', () => {
  const scenarios: Record<string, ReplayScenario> = {}

  beforeAll(async () => {
    for (const name of ['calm', 'raid', 'slow-rise', 'spike']) {
      scenarios[name] = await loadReplay(name)
    }
  })

  it.each(['calm', 'raid', 'slow-rise', 'spike'])('%s dure environ 10 minutes', (name) => {
    const messages = scenarios[name]?.messages ?? []

    expect(messages.at(-1)?.offsetMs).toBeGreaterThan(590_000)
    expect(messages.at(-1)?.offsetMs).toBeLessThan(600_000)
  })

  it('utilise une chaîne différente par scénario', () => {
    const channels = Object.values(scenarios).map((scenario) => scenario.channelId)

    expect(new Set(channels).size).toBe(4)
  })

  describe('calm', () => {
    it('reste à un débit faible et régulier', () => {
      const { messages } = scenarios.calm as ReplayScenario

      expect(rate(messages, 0, 600)).toBeGreaterThan(0.3)
      expect(rate(messages, 0, 600)).toBeLessThan(0.8)
      expect(peakRate(messages, 10)).toBeLessThan(2)
    })
  })

  describe('spike', () => {
    it("a un débit de base d'environ 2 messages par seconde", () => {
      const { messages } = scenarios.spike as ReplayScenario

      expect(rate(messages, 0, 300)).toBeGreaterThan(1.5)
      expect(rate(messages, 0, 300)).toBeLessThan(2.5)
    })

    it('a un pic net à 5 minutes, au moins dix fois le débit de base', () => {
      const { messages } = scenarios.spike as ReplayScenario
      const baseline = rate(messages, 0, 300)

      expect(peakRate(messages, 5, 300, 335)).toBeGreaterThan(baseline * 10)
      expect(peakRate(messages, 5, 0, 300)).toBeLessThan(baseline * 4)
    })

    it('revient au débit de base après le pic', () => {
      const { messages } = scenarios.spike as ReplayScenario

      expect(rate(messages, 400, 600)).toBeLessThan(3)
    })

    it('est porté par peu de comptes, qui reprennent des messages de hype', () => {
      const { messages } = scenarios.spike as ReplayScenario
      const burst = messages.filter(
        (message) => message.offsetMs >= 300_000 && message.offsetMs < 330_000,
      )

      const hype = burst.filter((message) => HYPE_TEXTS.has(message.text))

      expect(new Set(burst.map((message) => message.authorId)).size).toBeLessThanOrEqual(60)
      expect(hype.length / burst.length).toBeGreaterThan(0.5)
    })
  })

  describe('slow-rise', () => {
    it('monte de 2 à environ 10 messages par seconde', () => {
      const { messages } = scenarios['slow-rise'] as ReplayScenario

      expect(rate(messages, 0, 60)).toBeLessThan(4)
      expect(rate(messages, 540, 600)).toBeGreaterThan(8)
    })

    it('ne fait jamais de saut brusque : aucune fenêtre de 10 s ne dépasse deux fois les 60 s précédentes', () => {
      const { messages } = scenarios['slow-rise'] as ReplayScenario
      let worst = 0

      for (let t = 70; t <= 600; t += 1) {
        worst = Math.max(worst, rate(messages, t - 10, t) / rate(messages, t - 70, t - 10))
      }

      expect(worst).toBeLessThan(2)
    })
  })

  describe('raid', () => {
    it('envoie environ 400 messages en 6 secondes', () => {
      const { messages } = scenarios.raid as ReplayScenario
      const burst = messages.filter(
        (message) => message.offsetMs >= 300_000 && message.offsetMs < 306_000,
      )

      expect(burst.length).toBeGreaterThan(300)
      expect(burst.length).toBeLessThan(550)
    })

    it('vient de très nombreux comptes différents, avec des textes quasi identiques', () => {
      const { messages } = scenarios.raid as ReplayScenario
      const burst = messages.filter(
        (message) => message.offsetMs >= 300_000 && message.offsetMs < 306_000,
      )

      expect(new Set(burst.map((message) => message.authorId)).size).toBeGreaterThan(150)
      expect(new Set(burst.map((message) => message.text)).size).toBeLessThanOrEqual(3)
    })
  })

  it('les scénarios à pic dépassent nettement le calme', () => {
    const calm = peakRate((scenarios.calm as ReplayScenario).messages, 5)

    expect(peakRate((scenarios.spike as ReplayScenario).messages, 5)).toBeGreaterThan(calm * 10)
    expect(peakRate((scenarios.raid as ReplayScenario).messages, 5)).toBeGreaterThan(calm * 10)
  })
})
