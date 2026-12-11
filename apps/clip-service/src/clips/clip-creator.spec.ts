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

type Row = StoredClip & { reason?: string; url?: string }

/**
 * Stockage, verrou, Twitch, horloge et publication en mémoire, pilotés par le test. Le stockage
 * applique les mêmes conditions que PrismaClipStore.
 */
function setup(initial: Partial<StoredClip> = {}, { lockHeld = false } = {}) {
  const row: Row = {
    channelId: '1234',
    channelLogin: 'streamer_1',
    clipId: null,
    momentId: MOMENT_ID,
    requestedAt: null,
    status: 'pending',
    ...initial,
  }
  const pending = () => row.status === 'pending'
  const store = {
    cancelCreation: vi.fn<ClipStore['cancelCreation']>(() => {
      if (pending() && !row.clipId) {
        row.requestedAt = null
      }

      return Promise.resolve()
    }),
    find: vi.fn<ClipStore['find']>((momentId) =>
      Promise.resolve(momentId === row.momentId ? { ...row } : null),
    ),
    markConfirmed: vi.fn<ClipStore['markConfirmed']>((_momentId, clipId, url) => {
      const ok = pending() && (!row.clipId || row.clipId === clipId)

      if (ok) {
        Object.assign(row, { clipId, status: 'confirmed', url })
      }

      return Promise.resolve(ok)
    }),
    markFailed: vi.fn<ClipStore['markFailed']>((_momentId, status, reason) => {
      const ok = pending()

      if (ok) {
        Object.assign(row, { reason, status })
      }

      return Promise.resolve(ok)
    }),
    markRequested: vi.fn<ClipStore['markRequested']>((_momentId, clipId, requestedAt) => {
      const ok = pending() && !row.clipId

      if (ok) {
        Object.assign(row, { clipId, requestedAt })
      }

      return Promise.resolve(ok)
    }),
    pendingMomentIds: vi.fn<ClipStore['pendingMomentIds']>(() => Promise.resolve([])),
    reserveCreation: vi.fn<ClipStore['reserveCreation']>((_momentId, at) => {
      const ok = pending() && !row.clipId && !row.requestedAt

      if (ok) {
        row.requestedAt = at
      }

      return Promise.resolve(ok)
    }),
    savePending: vi.fn<ClipStore['savePending']>(() => Promise.resolve()),
  } satisfies ClipStore

  const lock = { extended: 0, held: lockHeld, released: 0 }
  const clipLock: ClipLock = {
    acquire: () => Promise.resolve(lock.held ? null : 'token'),
    extend: () => {
      lock.extended += 1

      return Promise.resolve(true)
    },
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

  return { advance: (ms: number) => (now += ms), creator, events, lock, row, store, twitch }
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
    const { creator, events, lock, row, store, twitch } = setup()
    twitch.getClip.mockResolvedValueOnce(null).mockResolvedValueOnce(twitchClip('Abc'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('confirmed')

    expect(store.reserveCreation).toHaveBeenCalledWith(MOMENT_ID, T0)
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

  it('relit le moment sous le verrou : fini entre-temps, il est ignoré', async () => {
    const { creator, events, row, store, twitch } = setup()
    store.find
      .mockResolvedValueOnce({ ...row })
      .mockResolvedValueOnce({ ...row, clipId: 'Abc', status: 'confirmed' })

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

  it('réessaie sur place l’enregistrement de l’identifiant, sans rappeler Twitch', async () => {
    const { creator, row, store, twitch } = setup()
    store.markRequested.mockRejectedValueOnce(new Error('connexion Postgres perdue'))
    twitch.getClip.mockResolvedValueOnce(twitchClip('Abc'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('confirmed')

    expect(twitch.createClip).toHaveBeenCalledTimes(1)
    expect(store.markRequested).toHaveBeenCalledTimes(2)
    expect(row).toMatchObject({ clipId: 'Abc', status: 'confirmed' })
  })

  it('confirme le clip même si son identifiant n’a jamais pu être enregistré', async () => {
    const { creator, row, store, twitch } = setup()
    store.markRequested.mockRejectedValue(new Error('connexion Postgres perdue'))
    twitch.getClip.mockResolvedValueOnce(twitchClip('Abc'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('confirmed')

    expect(twitch.createClip).toHaveBeenCalledTimes(1)
    expect(row).toMatchObject({ clipId: 'Abc', status: 'confirmed' })
  })

  it('ne rappelle pas Twitch après une création interrompue : échec sans nouvel essai', async () => {
    // Réservation faite, identifiant jamais enregistré (processus tué entre les deux).
    const { creator, events, row, twitch } = setup({ requestedAt: T0 })

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('failed')

    expect(twitch.createClip).not.toHaveBeenCalled()
    expect(row.status).toBe('failed')
    expect(row.reason).toMatch(/^Création du clip incertaine/)
    expect(events[0]).toMatchObject({ payload: { status: 'failed' }, subject: 'clip.failed' })
  })

  it('ne retente pas un 5xx de la création : Twitch a pu créer le clip', async () => {
    const { creator, row, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new TwitchApiError(504, 'Twitch n’a pas répondu'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('failed')

    expect(row).toMatchObject({
      reason:
        'Création du clip incertaine (Twitch a répondu 504 : Twitch n’a pas répondu) : pas de nouvel essai',
      status: 'failed',
    })
  })

  it('annule la réservation et laisse BullMQ retenter un 429 de la création', async () => {
    const { creator, events, lock, row, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new TwitchApiError(429, 'Too Many Requests'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).rejects.toThrow(
      'Too Many Requests',
    )

    expect(row).toMatchObject({ requestedAt: null, status: 'pending' })
    expect(events).toEqual([])
    expect(lock.released).toBe(1)

    // L'essai suivant peut redemander le clip.
    twitch.getClip.mockResolvedValueOnce(twitchClip('Abc'))
    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('confirmed')
    expect(twitch.createClip).toHaveBeenCalledTimes(2)
  })

  it('passe en échec un clip non confirmé au bout de 60 s', async () => {
    const { creator, events, lock, row, twitch } = setup()

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('failed')

    // Une vérification toutes les 5 s, de 0 à 60 s incluses.
    expect(twitch.getClip).toHaveBeenCalledTimes(CONFIRMATION_TIMEOUT_MS / 5000 + 1)
    // Le verrou est prolongé après chaque attente.
    expect(lock.extended).toBe(CONFIRMATION_TIMEOUT_MS / 5000)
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

  it('laisse BullMQ retenter une panne passagère pendant la confirmation', async () => {
    const { creator, events, lock, row, twitch } = setup({ clipId: 'Abc', requestedAt: T0 })
    twitch.getClip.mockRejectedValueOnce(new TwitchApiError(503, 'Twitch injoignable'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).rejects.toThrow(
      'Twitch injoignable',
    )

    expect(row.status).toBe('pending')
    expect(events).toEqual([])
    expect(lock.released).toBe(1)
  })

  it('passe en échec une panne passagère au dernier essai', async () => {
    const { creator, events, row, twitch } = setup({ clipId: 'Abc', requestedAt: T0 })
    twitch.getClip.mockRejectedValueOnce(new TwitchApiError(503, 'Twitch injoignable'))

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

  it('retente une panne du serveur de tokens Twitch', async () => {
    const { creator, row, twitch } = setup()
    twitch.createClip.mockRejectedValueOnce(new TwitchAuthError(503, 'Renouvellement refusé'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).rejects.toThrow(
      TwitchAuthError,
    )
    expect(row).toMatchObject({ requestedAt: null, status: 'pending' })

    twitch.createClip.mockRejectedValueOnce(new TwitchAuthError(503, 'Renouvellement refusé'))
    await expect(creator.process(MOMENT_ID, { lastAttempt: true })).resolves.toBe('failed')
    expect(row.reason).toBe('Service de token Twitch indisponible (503)')
  })

  it('ne retente pas un clip refusé par le contrat clip.confirmed', async () => {
    const { creator, row, twitch } = setup({ clipId: 'Abc', requestedAt: T0 })
    twitch.getClip.mockResolvedValueOnce({ ...twitchClip('Abc'), url: 'pas une url' })

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('failed')

    expect(row).toMatchObject({ reason: 'Erreur interne de clip-service', status: 'failed' })
  })

  it('garde le détail d’une erreur interne hors de clip.failed', async () => {
    const { creator, events, twitch } = setup({ clipId: 'Abc', requestedAt: T0 })
    twitch.getClip.mockRejectedValueOnce(new Error('connexion Postgres perdue'))

    await creator.process(MOMENT_ID, { lastAttempt: true })

    expect(events[0]).toMatchObject({ payload: { reason: 'Erreur interne de clip-service' } })
  })

  it('n’appelle pas Twitch quand un autre worker tient le verrou', async () => {
    const { creator, row, twitch } = setup({}, { lockHeld: true })

    await expect(creator.process(MOMENT_ID, { lastAttempt: true })).rejects.toThrow(ClipLockedError)

    expect(twitch.createClip).not.toHaveBeenCalled()
    expect(row.status).toBe('pending')
  })

  it('laisse remonter une panne de Postgres à la lecture, même au dernier essai', async () => {
    const { creator, store } = setup()
    store.find.mockRejectedValueOnce(new Error('connexion Postgres perdue'))

    await expect(creator.process(MOMENT_ID, { lastAttempt: true })).rejects.toThrow(
      'connexion Postgres perdue',
    )
  })

  it('ne publie rien pour un moment déjà fini ailleurs', async () => {
    const { creator, events, row, store, twitch } = setup({ clipId: 'Abc', requestedAt: T0 })
    // Un autre worker confirme le clip pendant l'attente.
    twitch.getClip.mockImplementationOnce(() => {
      row.status = 'confirmed'

      return Promise.resolve(twitchClip('Abc'))
    })

    await expect(creator.process(MOMENT_ID, { lastAttempt: false })).resolves.toBe('already-done')

    expect(store.markConfirmed).toHaveBeenCalledTimes(1)
    expect(events).toEqual([])
  })

  it('ignore un moment inconnu', async () => {
    const { creator, twitch } = setup()

    await expect(
      creator.process('0190a5b2-0000-7000-8000-000000000000', { lastAttempt: false }),
    ).resolves.toBe('already-done')
    expect(twitch.createClip).not.toHaveBeenCalled()
  })

  describe('abandon', () => {
    it('passe en échec un moment encore pending et publie clip.failed', async () => {
      const { creator, events, row } = setup()

      await creator.abandon(MOMENT_ID, new ClipLockedError(MOMENT_ID))

      expect(row).toMatchObject({
        reason: 'Clip toujours en cours de création par un autre worker',
        status: 'failed',
      })
      expect(events[0]).toMatchObject({ payload: { status: 'failed' }, subject: 'clip.failed' })
    })

    it('ne touche pas un moment déjà confirmé', async () => {
      const { creator, events, row } = setup({ clipId: 'Abc', status: 'confirmed' })

      await creator.abandon(MOMENT_ID, new Error('job bloqué'))

      expect(row.status).toBe('confirmed')
      expect(events).toEqual([])
    })
  })
})
