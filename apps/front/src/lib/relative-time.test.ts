import { describe, expect, it } from 'vitest'

import { formatRelativeTime } from './relative-time'

const NOW = Date.parse('2026-12-07T09:30:00.000Z')

describe('formatRelativeTime', () => {
  it.each([
    ['2026-12-07T09:29:40.000Z', 'maintenant'],
    ['2026-12-07T09:28:00.000Z', 'il y a 2 min'],
    ['2026-12-07T06:30:00.000Z', 'il y a 3 h'],
    ['2026-12-06T09:30:00.000Z', 'hier'],
    ['2026-12-02T09:30:00.000Z', 'il y a 5 j'],
  ])('formate %s en « %s »', (iso, expected) => {
    // ICU sépare le nombre de l'unité par une espace insécable, différente selon la version de Node.
    expect(formatRelativeTime(iso, NOW).replaceAll(/\s/gu, ' ')).toBe(expected)
  })
})
