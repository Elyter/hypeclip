import type { EventPayload, EventSubject } from '@hypeclip/contracts'

import { type Clip, TwitchApiError, TwitchAuthError } from '@hypeclip/twitch'
import { describe, expect, it, vi } from 'vitest'

import type { ClipLock } from './clip-lock'
import type { ClipStore, StoredClip } from './clip-store'

import {
  ClipCreator,
  ClipLockedError,
  type Clock,
  CONFIRMATION_TIMEOUT_MS,
  type TwitchClips,
} from './clip-creator'

const MOMENT_ID = '0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b'
const T0 = new Date('2026-12-07T12:00:00.000Z')

/** Stockage, verrou, Twitch, horloge et publication en mémoire, pilotés par le test. */
function setup(initial: Partial<StoredClip> = {}, { lockHeld = false } = {}) {
  const row: StoredClip & { reason?: string; url?: string } = {
    channelId: '1234',
    channelLogin: 'streamer_1',
    clipId: null,
    momentId: MOMENT_ID,
    requestedAt: null,
    status: 'pending',
    ...initial,
  }
  const store: ClipStore = {
    find: (momentId) => Promise.resolve(momentId === row.momentId ? { ...row } : null),
    markConfirmed: (_momentId, url) => {
      Object.assign(row, { status: 'confirmed', url })

      return Promise.resolve()
    },
    markFailed: (_momentId, status, reason) => {
      Object.assign(row, { reason, status })

      return Promise.resolve()
    },
    markRequested: (_momentId, clipId, requestedAt) => {
      Object.assign(row, { clipId, requestedAt })

      return Promise.resolve()
    },
    savePending: () => Promise.resolve(),
  }

  const lock = { held: lockHeld, released: 0 }
  const clipLock: ClipLock = {
    acquire: () => Promise.resolve(lock.held ? null : 'token'),
    release: () => {
      lock.released += 1

      return Promise.resolve()
    },
  }

  let now = T0.getTime()
  const clock: Clock = {
    now: () => new Date(now),
    sleep: (ms) => {
      now += ms

      return Promise.resolve()
    },
  }

  const twitch = {
    createClip: vi.fn<TwitchClips['createClip']>(() =>
      Promise.resolve({ editUrl: 'https://clips.twitch.tv/Abc/edit', id: 'Abc' }),
    ),
    getClip: vi.fn<TwitchClips['getClip']>(() => Promise.resolve(null)),
  }

  const events: { payload: unknown; subject: EventSubject }[] = []
  const publisher = {
    publish: <S extends EventSubject>(subject: S, payload: EventPayload<S>) => {
      events.push({ payload, subject })
    },
  }

  const creator = new ClipCreator(store, clipLock, twitch, publisher, clock)

  return { advance: (ms: number) => (now += ms), creator, events, lock, row, twitch }
}

function twitchClip(id: string): Clip {
  return {
    broadcasterId: '1234',
    createdAt: T0.toISOString(),
    duration: 30,
    id,
    thumbnailUrl: 'https://clips-media-assets2.twitch.tv/abc.jpg',
    title: 'Gros moment',
    url: `https://clips.twitch.tv/${id}`,
  }
}

describe('ClipCreator', () => {
  it('crée le clip, enregistre son identifiant puis le confirme', async () => {
    const { creator, events, lock, row, twitch } = setup()
    twitch.getClip.mockResolvedValueOnce(null).mockResolvedValueOnce(twitchClip('Abc'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('confirmed')

    expect(twitch.createClip).toHaveBeenCalledWith('1234')
    expect(row).toMatchObject({
      clipId: 'Abc',
      requestedAt: T0,
      status: 'confirmed',
      url: 'https://clips.twitch.tv/Abc',
    })
    expect(events).toEqual([
      {
        payload: {
          channelId: '1234',
          channelLogin: 'streamer_1',
          clipId: 'Abc',
          confirmedAt: '2026-12-07T12:00:05.000Z',
          momentId: MOMENT_ID,
          url: 'https://clips.twitch.tv/Abc',
        },
        subject: 'clip.confirmed',
      },
    ])
    expect(lock.released).toBe(1)
  })

  it('ignore un job rejoué dont le clip est déjà confirmé', async () => {
    const { creator, events, twitch } = setup({ clipId: 'Abc', status: 'confirmed' })

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('already-done')

    expect(twitch.createClip).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  it('ne recrée pas un clip déjà créé par un job interrompu', async () => {
    const { creator, twitch } = setup({ clipId: 'Abc', requestedAt: T0 })
    twitch.getClip.mockResolvedValueOnce(twitchClip('Abc'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('confirmed')

    expect(twitch.createClip).not.toHaveBeenCalled()
  })

  it('passe en échec un clip non confirmé au bout de 60 s', async () => {
    const { creator, events, row, twitch } = setup()

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('failed')

    // Une vérification toutes les 5 s, de 0 à 60 s incluses.
    expect(twitch.getClip).toHaveBeenCalledTimes(CONFIRMATION_TIMEOUT_MS / 5000 + 1)
    expect(row).toMatchObject({
      reason: 'Clip non confirmé par Twitch au bout de 60 s',
      status: 'failed',
    })
    expect(events).toEqual([
      {
        payload: {
          channelId: '1234',
          failedAt: '2026-12-07T12:01:00.000Z',
          momentId: MOMENT_ID,
          reason: 'Clip non confirmé par Twitch au bout de 60 s',
          status: 'failed',
        },
        subject: 'clip.failed',
      },
    ])
  })

  it('compte les 60 s depuis la création, même après une reprise', async () => {
    const { advance, creator, twitch } = setup({ clipId: 'Abc', requestedAt: T0 })
    advance(70_000)

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('failed')

    expect(twitch.getClip).toHaveBeenCalledTimes(1)
  })

  it('marque le moment skipped, sans nouvel essai, quand Twitch refuse le clip', async () => {
    const { creator, events, row, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new TwitchApiError(403, 'Clips are disabled'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('skipped')

    expect(row).toMatchObject({
      reason: 'Twitch a refusé le clip : Clips are disabled',
      status: 'skipped',
    })
    expect(events[0]).toMatchObject({ payload: { status: 'skipped' }, subject: 'clip.failed' })
  })

  it('laisse BullMQ retenter une panne passagère de Twitch', async () => {
    const { creator, events, lock, row, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new TwitchApiError(503, 'Twitch injoignable'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).rejects.toThrow(
      'Twitch injoignable',
    )

    expect(row.status).toBe('pending')
    expect(events).toEqual([])
    expect(lock.released).toBe(1)
  })

  it('passe en échec une panne passagère au dernier essai', async () => {
    const { creator, events, row, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new TwitchApiError(503, 'Twitch injoignable'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: true })).resolves.toBe('failed')

    expect(row).toMatchObject({
      reason: 'Twitch a répondu 503 : Twitch injoignable',
      status: 'failed',
    })
    expect(events[0]).toMatchObject({ payload: { status: 'failed' }, subject: 'clip.failed' })
  })

  it('ne retente pas un token du bot refusé', async () => {
    const { creator, row, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new TwitchAuthError(400, 'Renouvellement refusé'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('failed')

    expect(row).toMatchObject({ reason: 'Token Twitch du bot refusé', status: 'failed' })
  })

  it('garde le détail d’une erreur interne hors de clip.failed', async () => {
    const { creator, events, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new Error('connexion Postgres perdue'))

    await creator.process(MOMENT_ID, { lastAttempt: true })

    expect(events[0]).toMatchObject({ payload: { reason: 'Erreur interne de clip-service' } })
  })

  it('n’appelle pas Twitch quand un autre worker tient le verrou', async () => {
    const { creator, row, twitch } = setup({}, { lockHeld: true })

    await expect(creator.process(MOMENT_ID, { lastAttempt: true })).rejects.toThrow(ClipLockedError)

    expect(twitch.createClip).not.toHaveBeenCalled()
    expect(row.status).toBe('pending')
  })

  it('ignore un moment inconnu', async () => {
    const { creator, twitch } = setup()

    await expect(
      creator.process('0190a5b2-0000-7000-8000-000000000000', { lastAttempt: false }),
    ).resolves.toBe('already-done')
    expect(twitch.createClip).not.toHaveBeenCalled()
  })
})
