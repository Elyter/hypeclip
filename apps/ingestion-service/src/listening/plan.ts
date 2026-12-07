import type { LiveChannel } from './lease-store'

export interface TickInput {
  /** Instances vivantes, y compris celle-ci. */
  instances: string[]
  /** Chaînes en live. */
  live: LiveChannel[]
  /** Titulaire du bail de chaque chaîne en live. Les chaînes absentes de la table sont libres. */
  owners: Map<string, string | undefined>
  self: string
}

export interface TickPlan {
  /** Chaînes libres à tenter de prendre, dans l'ordre, jusqu'à `quota` prises. */
  candidates: LiveChannel[]
  /** Nombre de chaînes qu'elle peut encore prendre. */
  quota: number
  /** Chaînes tenues par cette instance, à rendre. */
  release: string[]
}

/**
 * Décide quoi rendre et quoi prendre pour que les chaînes soient réparties à une chaîne près.
 *
 * - Part équitable : `floor(L / N)` chaînes pour chaque instance, `ceil(L / N)` pour celles qui
 *   se partagent le reste. Prendre jusqu'à la part basse est toujours permis (la somme des parts
 *   basses ne dépasse jamais L). La chaîne en plus n'est prise que par une instance qui n'en a pas
 *   plus que les autres.
 * - On rend ce qui dépasse `ceil(L / N)`, et une chaîne quand on en a au moins 2 de plus que
 *   l'instance la moins chargée. Une instance qui a rendu ne reprend pas dans le même tour.
 * - Les chaînes libres sont tentées dans un ordre propre à chaque instance : elles ne se disputent
 *   pas toutes la même chaîne.
 */
export function planTick({ instances, live, owners, self }: TickInput): TickPlan {
  const counts = new Map(instances.map((instance) => [instance, 0]))

  for (const channel of live) {
    const owner = owners.get(channel.id)

    if (owner !== undefined && counts.has(owner)) {
      counts.set(owner, (counts.get(owner) ?? 0) + 1)
    }
  }

  const held = live.filter((channel) => owners.get(channel.id) === self)
  const share = instances.length === 0 ? 0 : live.length / instances.length
  const low = Math.floor(share)
  const high = Math.ceil(share)
  const lowest = Math.min(...counts.values())

  // Les chaînes à rendre : celles qui dépassent la part haute, puis une de plus en cas d'écart.
  let excess = Math.max(held.length - high, held.length - lowest >= 2 ? 1 : 0)

  excess = Math.min(excess, held.length)

  const release = held
    .toSorted((a, b) => rank(self, b.id) - rank(self, a.id))
    .slice(0, excess)
    .map((channel) => channel.id)

  if (release.length > 0) {
    return { candidates: [], quota: 0, release }
  }

  const free = live
    .filter((channel) => owners.get(channel.id) === undefined)
    .toSorted((a, b) => rank(self, a.id) - rank(self, b.id))

  // La chaîne au-dessus de la part basse n'est permise qu'aux instances les moins chargées.
  let quota = 0

  if (held.length < low) {
    quota = low - held.length
  } else if (held.length < high && held.length <= lowest) {
    quota = 1
  }

  return { candidates: free, quota, release: [] }
}

/** Hash FNV-1a : un ordre stable, différent d'une instance à l'autre. */
function rank(instance: string, channelId: string): number {
  let hash = 0x81_1c_9d_c5

  for (const char of `${instance}:${channelId}`) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01_00_01_93)
  }

  return hash >>> 0
}
