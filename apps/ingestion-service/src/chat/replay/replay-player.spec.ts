import type { ChatMessageReceived } from '@hypeclip/contracts'

import { chatMessageReceivedSchema } from '@hypeclip/contracts'
import { describe, expect, it } from 'vitest'

import type { ReplayScenario } from './replay-file'
import type { ReplayClock } from './replay-player'

import { playReplay } from './replay-player'

const START = Date.parse('2026-12-07T09:00:00.000Z')

const scenario: ReplayScenario = {
  channelId: '900000009',
  channelLogin: 'replay_test',
  description: 'test',
  messages: [
    { authorId: 'u1', offsetMs: 0, text: 'a' },
    { authorId: 'u2', offsetMs: 1000, text: 'b' },
    { authorId: 'u3', offsetMs: 1000, text: 'c' },
    { authorId: 'u1', offsetMs: 5000, text: 'd' },
  ],
}

/** Horloge virtuelle : sleep fait avancer le temps sans attendre. */
function createFakeClock(start = START) {
  let now = start
  const sleeps: number[] = []
  const clock: ReplayClock = {
    now: () => now,
    sleep: (ms) => {
      sleeps.push(ms)
      now += ms

      return Promise.resolve()
    },
  }

  return { clock, elapsed: () => now - start, sleeps }
}

async function replay(speed: number, overrides: Partial<Parameters<typeof playReplay>[0]> = {}) {
  const { clock, elapsed, sleeps } = createFakeClock()
  const messages: ChatMessageReceived[] = []
  const sent = await playReplay({
    clock,
    onMessage: (message) => {
      messages.push(message)
    },
    scenario,
    scenarioName: 'test',
    speed,
    ...overrides,
  })

  return { elapsed: elapsed(), messages, sent, sleeps }
}

describe('playReplay', () => {
  it("envoie tous les messages dans l'ordre", async () => {
    const { messages, sent } = await replay(1)

    expect(sent).toBe(4)
    expect(messages.map((message) => message.text)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('respecte les écarts enregistrés à vitesse réelle', async () => {
    const { elapsed, sleeps } = await replay(1)

    // 0 s, puis 1 s, 0 (même instant), 4 s : 5 s en tout.
    expect(sleeps.filter((ms) => ms > 0)).toEqual([1000, 4000])
    expect(elapsed).toBe(5000)
  })

  it('divise les écarts par la vitesse', async () => {
    const { elapsed, sleeps } = await replay(10)

    expect(sleeps.filter((ms) => ms > 0)).toEqual([100, 400])
    expect(elapsed).toBe(500)
  })

  it('accepte une vitesse inférieure à 1 (ralenti)', async () => {
    const { elapsed } = await replay(0.5)

    expect(elapsed).toBe(10_000)
  })

  it('date les messages selon le temps enregistré, même accéléré', async () => {
    const { messages } = await replay(10)

    expect(messages.map((message) => Date.parse(message.sentAt) - START)).toEqual([
      0, 1000, 1000, 5000,
    ])
  })

  it('produit des messages conformes au contrat', async () => {
    const { messages } = await replay(100)

    for (const message of messages) {
      expect(() => chatMessageReceivedSchema.parse(message)).not.toThrow()
      expect(message.channelId).toBe('900000009')
    }
  })

  it('donne un identifiant unique à chaque message', async () => {
    const { messages } = await replay(100)

    expect(new Set(messages.map((message) => message.messageId)).size).toBe(4)
  })

  it('ne réutilise pas les identifiants quand le scénario est rejoué plus tard', async () => {
    const first = await replay(100)
    const later = createFakeClock(START + 60_000)
    const second: ChatMessageReceived[] = []

    await playReplay({
      clock: later.clock,
      onMessage: (message) => {
        second.push(message)
      },
      scenario,
      scenarioName: 'test',
      speed: 100,
    })

    expect(second[0]?.messageId).not.toBe(first.messages[0]?.messageId)
  })

  it("s'arrête quand le signal est annulé", async () => {
    const controller = new AbortController()
    const { messages, sent } = await replay(1, {
      onMessage: (message) => {
        if (message.text === 'b') {
          controller.abort()
        }
      },
      signal: controller.signal,
    })

    expect(messages).toHaveLength(0)
    // a et b sont envoyés, puis la boucle voit l'annulation avant c.
    expect(sent).toBe(2)
  })

  it("n'envoie rien si le signal est déjà annulé", async () => {
    const controller = new AbortController()

    controller.abort()

    const { sent } = await replay(1, { signal: controller.signal })

    expect(sent).toBe(0)
  })

  it("remonte une erreur de l'envoi", async () => {
    await expect(
      replay(1, {
        onMessage: () => {
          throw new Error('NATS est tombé')
        },
      }),
    ).rejects.toThrow('NATS est tombé')
  })

  it("rend la main à la boucle d'événements quand il n'y a pas d'attente", async () => {
    const many: ReplayScenario = {
      ...scenario,
      messages: Array.from({ length: 450 }, () => ({ authorId: 'u1', offsetMs: 0, text: 'x' })),
    }
    const { clock, sleeps } = createFakeClock()

    await playReplay({
      clock,
      onMessage: () => {},
      scenario: many,
      scenarioName: 'many',
      speed: 1,
    })

    // Messages 0, 200 et 400 : une pause de 0 ms chaque fois.
    expect(sleeps).toEqual([0, 0, 0])
  })
})
