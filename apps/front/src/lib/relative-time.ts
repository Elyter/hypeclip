const formatter = new Intl.RelativeTimeFormat('fr', { numeric: 'auto', style: 'short' })

const UNITS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
]

/** Durée écoulée depuis `iso`, en français : « il y a 2 min », « hier », « maintenant ». */
export function formatRelativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000)

  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) {
      return formatter.format(Math.trunc(seconds / size), unit)
    }
  }

  return formatter.format(0, 'second')
}
