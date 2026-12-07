import { connect, type NatsConnection } from '@nats-io/transport-node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { decodeEvent, encodeEvent, eventSubjects, type MomentDetected } from './index.js'

// Test d'intégration : il demande un NATS lancé (`docker compose up -d --wait nats`).
const NATS_URL = process.env.NATS_URL ?? 'nats://127.0.0.1:4222'

const moment: MomentDetected = {
  baselineRate: 2.5,
  channelId: '1234',
  channelLogin: 'some_streamer',
  detectedAt: '2026-12-07T09:30:00.000Z',
  momentId: '3f2a9c10-1111-4222-8333-0123456789ab',
  peakRate: 40,
}

describe('NATS avec les contrats', () => {
  let publisher: NatsConnection
  let subscriber: NatsConnection

  beforeAll(async () => {
    // Deux connexions : le publisher et le subscriber sont deux services distincts.
    publisher = await connect({ servers: NATS_URL })
    subscriber = await connect({ servers: NATS_URL })
  })

  afterAll(async () => {
    // Si NATS n'est pas lancé, `connect` a échoué dans beforeAll : on ne masque pas cette erreur.
    await publisher?.drain()
    await subscriber?.drain()
  })

  it('transporte un événement validé de bout en bout', async () => {
    const subscription = subscriber.subscribe(eventSubjects.momentDetected, { max: 1 })
    await subscriber.flush()

    publisher.publish(eventSubjects.momentDetected, encodeEvent('moment.detected', moment))

    for await (const message of subscription) {
      expect(message.subject).toBe(eventSubjects.momentDetected)
      expect(decodeEvent('moment.detected', message.data)).toEqual(moment)
    }
  })

  it('rejette à la réception un message qui ne respecte pas le contrat', async () => {
    const subscription = subscriber.subscribe(eventSubjects.momentDetected, { max: 1 })
    await subscriber.flush()

    // Un service qui contourne encodeEvent : le récepteur doit le détecter.
    publisher.publish(
      eventSubjects.momentDetected,
      new TextEncoder().encode(JSON.stringify({ ...moment, momentId: 'pas-un-uuid' })),
    )

    for await (const message of subscription) {
      expect(() => decodeEvent('moment.detected', message.data)).toThrow()
    }
  })

  it('ne livre pas un message aux abonnés des autres sujets', async () => {
    const received: string[] = []
    const other = subscriber.subscribe(eventSubjects.clipConfirmed, {
      callback: (_error, message) => {
        received.push(message.subject)
      },
    })
    await subscriber.flush()

    publisher.publish(eventSubjects.momentDetected, encodeEvent('moment.detected', moment))
    await publisher.flush()
    await subscriber.flush()

    expect(received).toEqual([])
    other.unsubscribe()
  })
})
