import { describe, expect, it } from 'vitest'

import type { LiveChannel } from './lease-store'

import { planTick } from './plan'

function channels(count: number): LiveChannel[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(100 + index),
    login: `chaine_${index}`,
  }))
}

function owned(live: LiveChannel[], ownersByIndex: (string | undefined)[]) {
  return new Map(live.map((channel, index) => [channel.id, ownersByIndex[index]]))
}

describe('planTick', () => {
  it('prend toutes les chaînes quand elle est seule', () => {
    const live = channels(5)
    const plan = planTick({ instances: ['a'], live, owners: owned(live, []), self: 'a' })

    expect(plan.quota).toBe(5)
    expect(plan.release).toEqual([])
    expect(plan.candidates).toHaveLength(5)
  })

  it('prend sa part basse, puis une de plus seulement si elle est parmi les moins chargées', () => {
    const live = channels(11)
    // 2 instances, 11 chaînes : parts de 5 et 6.
    const start = planTick({ instances: ['a', 'b'], live, owners: owned(live, []), self: 'a' })

    expect(start.quota).toBe(5)

    // 5 chaînes pour a, 5 pour b, une libre : a et b sont à égalité, chacune peut la tenter.
    const owners = owned(live, ['a', 'a', 'a', 'a', 'a', 'b', 'b', 'b', 'b', 'b', undefined])

    expect(planTick({ instances: ['a', 'b'], live, owners, self: 'a' }).quota).toBe(1)
  })

  it("ne prend pas la chaîne en plus quand l'autre instance en a moins", () => {
    const live = channels(5)
    // a en a 3, b en a 1, une libre : b doit la prendre, pas a (3 est déjà la part haute).
    const owners = owned(live, ['a', 'a', 'a', 'b', undefined])

    expect(planTick({ instances: ['a', 'b'], live, owners, self: 'a' }).quota).toBe(0)
    expect(planTick({ instances: ['a', 'b'], live, owners, self: 'b' }).quota).toBe(1)
  })

  it('rend ce qui dépasse la part haute', () => {
    const live = channels(10)
    const owners = owned(
      live,
      Array.from({ length: 10 }, () => 'a'),
    )
    const plan = planTick({ instances: ['a', 'b'], live, owners, self: 'a' })

    expect(plan.release).toHaveLength(5)
    expect(plan.candidates).toEqual([])
  })

  it('rend une chaîne quand elle en a deux de plus que la moins chargée (2, 2, 0)', () => {
    const live = channels(4)
    const owners = owned(live, ['a', 'a', 'b', 'b'])

    expect(planTick({ instances: ['a', 'b', 'c'], live, owners, self: 'a' }).release).toHaveLength(
      1,
    )
    expect(planTick({ instances: ['a', 'b', 'c'], live, owners, self: 'c' }).release).toEqual([])
  })

  it("ne rend rien quand l'écart est d'une chaîne", () => {
    const live = channels(4)
    const owners = owned(live, ['a', 'a', 'b', 'c'])

    expect(planTick({ instances: ['a', 'b', 'c'], live, owners, self: 'a' }).release).toEqual([])
  })

  it('ne prend rien quand elle vient de rendre une chaîne', () => {
    const live = channels(4)
    const owners = owned(live, ['a', 'a', 'b', 'b'])
    const plan = planTick({ instances: ['a', 'b', 'c'], live, owners, self: 'a' })

    expect(plan.quota).toBe(0)
    expect(plan.candidates).toEqual([])
  })

  it("ne compte pas les chaînes d'une instance qui n'est plus vivante", () => {
    const live = channels(4)
    // d est morte : ses 2 baux n'expirent que dans quelques secondes, a et b ne les prennent pas.
    const owners = owned(live, ['d', 'd', undefined, undefined])

    expect(planTick({ instances: ['a', 'b'], live, owners, self: 'a' }).quota).toBe(2)
  })

  it('essaie les chaînes libres dans un ordre propre à chaque instance', () => {
    const live = channels(20)
    const orders = ['a', 'b', 'c'].map((self) =>
      planTick({ instances: ['a', 'b', 'c'], live, owners: owned(live, []), self }).candidates.map(
        (channel) => channel.id,
      ),
    )

    expect(new Set(orders.map((order) => order[0])).size).toBeGreaterThan(1)
  })

  it('ne fait rien sans chaîne en live', () => {
    const plan = planTick({ instances: ['a'], live: [], owners: new Map(), self: 'a' })

    expect(plan).toEqual({ candidates: [], quota: 0, release: [] })
  })
})
