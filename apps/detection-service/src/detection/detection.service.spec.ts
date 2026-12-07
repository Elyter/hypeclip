import type { ChatMessageReceived, MomentDetected } from '@hypeclip/contracts'

import { describe, expect, it } from 'vitest'

import { type DetectionConfig, loadDetectionConfig } from '../config/detection-config'
import { InMemoryDetectionStore } from '../testing/in-memory-detection-store'
import { burst, loadReplayMessages, REPLAY_START_MS } from '../testing/replays'
import { DetectionService } from './detection.service'

const config: DetectionConfig = loadDetectionConfig({ REDIS_URL: 'redis://localhost:6379' })

/** Fait passer les messages dans l'ordre et renvoie les moments détectés. */
async function detect(messages: ChatMessageReceived[]): Promise<MomentDetected[]> {
  const service = new DetectionService(config, new InMemoryDetectionStore())
  const moments: MomentDetected[] = []

  for (const message of messages) {
    const moment = await service.handle(message)

    if (moment) {
      moments.push(moment)
    }
  }

  return moments
}

/** Un chat régulier de 2 messages par seconde pendant `seconds` secondes, puis un pic. */
function steadyChat(channelId: string, seconds: number, startMs = REPLAY_START_MS) {
  return burst({ channelId, count: seconds * 2, durationMs: seconds * 1000, startMs })
}

describe('DetectionService sur les scénarios de replay (US6)', () => {
  it('un pic franc déclenche exactement un moment', async () => {
    const moments = await detect(loadReplayMessages('spike'))

    expect(moments).toHaveLength(1)
    expect(moments[0]).toMatchObject({ channelId: '900000002', channelLogin: 'replay_spike' })
    expect(moments[0]?.peakRate).toBeGreaterThanOrEqual((moments[0]?.baselineRate ?? Infinity) * 3)
  })

  it('situe le moment pendant le pic (entre 5 min et 5 min 20)', async () => {
    const [moment] = await detect(loadReplayMessages('spike'))
    const offsetS = (Date.parse(moment?.detectedAt ?? '') - REPLAY_START_MS) / 1000

    expect(offsetS).toBeGreaterThanOrEqual(300)
    expect(offsetS).toBeLessThan(320)
  })

  it('un chat calme pendant 10 min ne déclenche aucun moment', async () => {
    expect(await detect(loadReplayMessages('calm'))).toHaveLength(0)
  })

  it("une montée lente n'est pas un pic", async () => {
    expect(await detect(loadReplayMessages('slow-rise'))).toHaveLength(0)
  })

  it('un raid déclenche un seul moment', async () => {
    const moments = await detect(loadReplayMessages('raid'))

    expect(moments).toHaveLength(1)
    expect(moments[0]?.channelLogin).toBe('replay_raid')
  })

  it("donne le même résultat quel que soit l'horaire du replay", async () => {
    const later = await detect(
      loadReplayMessages('spike', { startMs: REPLAY_START_MS + 86_400_000 }),
    )

    expect(later).toHaveLength(1)
  })
})

describe('DetectionService : doublons', () => {
  const CHANNEL = '111'
  const spike = (startMs: number) =>
    burst({ channelId: CHANNEL, count: 400, durationMs: 10_000, startMs })

  it('deux pics à moins de 90 s sur la même chaîne ne créent qu un moment', async () => {
    const t = REPLAY_START_MS
    const messages = [
      ...steadyChat(CHANNEL, 120, t),
      ...spike(t + 120_000),
      ...steadyChat(CHANNEL, 30, t + 130_000),
      ...spike(t + 160_000), // 40 s après la fin du premier pic
      ...steadyChat(CHANNEL, 30, t + 170_000),
    ]

    expect(await detect(messages)).toHaveLength(1)
  })

  it('deux pics espacés de plus de 90 s créent deux moments', async () => {
    const t = REPLAY_START_MS
    const messages = [
      ...steadyChat(CHANNEL, 120, t),
      ...spike(t + 120_000),
      ...steadyChat(CHANNEL, 150, t + 130_000),
      ...spike(t + 280_000), // 160 s après le début du premier
      ...steadyChat(CHANNEL, 30, t + 290_000),
    ]

    expect(await detect(messages)).toHaveLength(2)
  })

  it('un pic sur une chaîne ne bloque pas une autre chaîne', async () => {
    const t = REPLAY_START_MS
    const messages = [
      ...steadyChat('111', 120, t),
      ...steadyChat('222', 120, t),
      ...burst({ channelId: '111', count: 400, durationMs: 10_000, startMs: t + 120_000 }),
      ...burst({ channelId: '222', count: 400, durationMs: 10_000, startMs: t + 125_000 }),
      ...steadyChat('111', 20, t + 130_000),
      ...steadyChat('222', 20, t + 135_000),
    ].toSorted((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt))

    const moments = await detect(messages)

    expect(
      moments.map((moment) => moment.channelId).toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(['111', '222'])
  })

  it('un chat chargé et régulier qui démarre à froid ne déclenche rien', async () => {
    // 10 msg/s depuis le premier message, pendant 5 min : c'est la normale de cette chaîne.
    const messages = burst({
      channelId: CHANNEL,
      count: 3000,
      durationMs: 300_000,
      startMs: REPLAY_START_MS,
    })

    expect(await detect(messages)).toHaveLength(0)
  })

  it('un chat chargé redémarre à froid sans moment quand Redis perd ses clés', async () => {
    const store = new InMemoryDetectionStore()
    const service = new DetectionService(config, store)
    const messages = burst({
      channelId: CHANNEL,
      count: 3000,
      durationMs: 300_000,
      startMs: REPLAY_START_MS,
    })
    const moments: MomentDetected[] = []

    for (const [index, message] of messages.entries()) {
      if (index === 1500) {
        store.forget(CHANNEL)
      }

      const moment = await service.handle(message)

      if (moment) {
        moments.push(moment)
      }
    }

    expect(moments).toHaveLength(0)
  })

  it('un pic pendant la chauffe de la chaîne est ignoré', async () => {
    expect(
      await detect(
        burst({ channelId: CHANNEL, count: 500, durationMs: 10_000, startMs: REPLAY_START_MS }),
      ),
    ).toHaveLength(0)
  })

  it('un silence puis un message ne publie pas de moment à 0 msg/s', async () => {
    const t = REPLAY_START_MS
    const messages = [...steadyChat(CHANNEL, 60, t), ...steadyChat(CHANNEL, 1, t + 120_000)]

    expect(await detect(messages)).toHaveLength(0)
  })
})

describe('DetectionService : le moment publié respecte le contrat', () => {
  it('porte un identifiant unique par moment', async () => {
    const first = await detect(loadReplayMessages('spike'))
    const second = await detect(loadReplayMessages('spike'))

    expect(first[0]?.momentId).not.toBe(second[0]?.momentId)
    expect(first[0]?.momentId).toMatch(/^[\da-f-]{36}$/)
  })
})
