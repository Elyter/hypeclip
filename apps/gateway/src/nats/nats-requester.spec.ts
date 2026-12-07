import { type Clip } from '@hypeclip/contracts'
import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common'
import { type ClientProxy } from '@nestjs/microservices'
import { EmptyResponseException } from '@nestjs/microservices/errors/empty-response.exception'
import { NEVER, type Observable, of, throwError } from 'rxjs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { NatsRequester, REQUEST_TIMEOUT_MS } from './nats-requester'

const CLIP: Clip = {
  channelId: '1234',
  channelLogin: 'some_streamer',
  clipId: 'AwkwardClipId',
  confirmedAt: '2026-12-07T09:30:00.000Z',
  momentId: '3f2a9c10-1111-4222-8333-0123456789ab',
  url: 'https://clips.twitch.tv/AwkwardClipId',
}

function requesterReplying(reply: Observable<unknown>) {
  const send = vi.fn(() => reply)
  const requester = new NatsRequester({ send } as unknown as ClientProxy)

  return { requester, send }
}

describe('NatsRequester', () => {
  beforeAll(() => {
    // Les erreurs journalisées sont attendues ici.
    Logger.overrideLogger(false)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('envoie la requête sur son sujet et renvoie la réponse validée', async () => {
    const response = { clips: [CLIP], nextCursor: null }
    const { requester, send } = requesterReplying(of(response))

    await expect(requester.request('clip.list', { limit: 20 })).resolves.toEqual(response)
    expect(send).toHaveBeenCalledWith('clip.list', { limit: 20 })
  })

  it('n’envoie pas une requête hors contrat', async () => {
    const { requester, send } = requesterReplying(of({}))

    await expect(requester.request('clip.list', { limit: 0 })).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
  })

  it('répond 502 si la réponse ne respecte pas le contrat', async () => {
    const clip = { ...CLIP, url: 'javascript:alert(1)' }
    const { requester } = requesterReplying(of({ clips: [clip], nextCursor: null }))

    await expect(requester.request('clip.list', { limit: 20 })).rejects.toThrow(BadGatewayException)
  })

  it('répond 400 si le service refuse la requête', async () => {
    const error = { code: 'INVALID_REQUEST', issues: [{ message: 'curseur illisible' }] }
    const { requester } = requesterReplying(throwError(() => error))

    await expect(requester.request('clip.list', { cursor: 'abc', limit: 20 })).rejects.toThrow(
      BadRequestException,
    )
  })

  it('répond 502 si le service échoue', async () => {
    const error = { message: 'Internal server error', status: 'error' }
    const { requester } = requesterReplying(throwError(() => error))

    await expect(requester.request('clip.list', { limit: 20 })).rejects.toThrow(BadGatewayException)
  })

  it('répond 503 si NATS est injoignable', async () => {
    const { requester } = requesterReplying(throwError(() => new Error('CONNECTION_REFUSED')))

    await expect(requester.request('clip.list', { limit: 20 })).rejects.toThrow(
      ServiceUnavailableException,
    )
  })

  it('répond 503 si aucun service n’est abonné au sujet', async () => {
    const { requester } = requesterReplying(
      throwError(() => new EmptyResponseException('clip.list')),
    )

    await expect(requester.request('clip.list', { limit: 20 })).rejects.toThrow(
      ServiceUnavailableException,
    )
  })

  it('répond 504 si le service ne répond pas dans le délai', async () => {
    vi.useFakeTimers()
    const { requester } = requesterReplying(NEVER)
    const result = requester.request('clip.list', { limit: 20 })
    const assertion = expect(result).rejects.toThrow(GatewayTimeoutException)

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    await assertion
  })

  it('respecte le délai passé en option, au lieu du délai par défaut', async () => {
    vi.useFakeTimers()
    const { requester } = requesterReplying(NEVER)
    let settled = false
    const result = requester
      .request('clip.list', { limit: 20 }, { timeoutMs: 10_000 })
      .finally(() => {
        settled = true
      })
    const assertion = expect(result).rejects.toThrow(GatewayTimeoutException)

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000 - REQUEST_TIMEOUT_MS)
    await assertion
  })
})
