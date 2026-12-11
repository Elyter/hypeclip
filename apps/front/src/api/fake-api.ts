import { type Clip, type ClipListResponse, clipSchema } from '@hypeclip/contracts'

import { CLIP_PAGE_SIZE } from './clips'

/**
 * Fausse gateway, pour développer sans le back (`VITE_FAKE_API=true`) et pour les tests.
 * Elle répond à `GET /clips` comme la vraie : même pagination par curseur, mêmes schémas. Côté
 * connexion, le visiteur n'a jamais de session : `POST /auth/refresh` répond 401.
 */

const FAKE_CHANNELS = [
  { id: '1001', login: 'zerator' },
  { id: '1002', login: 'kamet0' },
  { id: '1003', login: 'gotaga' },
  { id: '1004', login: 'domingo' },
] as const

interface FakeFetchOptions {
  /** Latence simulée, pour voir l'état de chargement en développement. */
  readonly delayMs?: number
}

/** Un `fetch` qui sert `clips` sur `GET /clips`, quel que soit l'hôte. */
export function createFakeFetch(
  clips: readonly Clip[],
  { delayMs = 0 }: FakeFetchOptions = {},
): typeof fetch {
  const sorted = clips.toSorted(
    (a, b) => b.confirmedAt.localeCompare(a.confirmedAt) || b.clipId.localeCompare(a.clipId),
  )

  return async (input) => {
    const url = new URL(input instanceof Request ? input.url : input)

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }

    if (url.pathname.endsWith('/auth/refresh')) {
      return Response.json({ message: 'Pas de session' }, { status: 401 })
    }

    if (url.pathname.endsWith('/auth/logout')) {
      return new Response(null, { status: 204 })
    }

    if (!url.pathname.endsWith('/clips')) {
      return Response.json({ message: 'Not Found' }, { status: 404 })
    }

    const offset = decodeCursor(url.searchParams.get('cursor'))
    const limit = Number(url.searchParams.get('limit') ?? CLIP_PAGE_SIZE)

    if (offset === undefined || !Number.isInteger(limit) || limit < 1) {
      return Response.json({ message: 'Bad Request' }, { status: 400 })
    }

    const login = url.searchParams.get('channelLogin')
    const matching = login ? sorted.filter((clip) => clip.channelLogin === login) : sorted
    const end = offset + limit
    const body: ClipListResponse = {
      clips: matching.slice(offset, end),
      nextCursor: end < matching.length ? `p${String(end)}` : null,
    }

    return Response.json(body)
  }
}

/**
 * `count` clips conformes au contrat, du plus récent au plus ancien, un toutes les 3 minutes
 * avant `now`, répartis à tour de rôle sur quatre chaînes.
 */
export function makeFakeClips(count: number, now = Date.now()): Clip[] {
  return Array.from({ length: count }, (_, index) => {
    const channel = FAKE_CHANNELS[index % FAKE_CHANNELS.length] ?? FAKE_CHANNELS[0]
    const clipId = `FakeClip${String(index)}`

    return clipSchema.parse({
      channelId: channel.id,
      channelLogin: channel.login,
      clipId,
      confirmedAt: new Date(now - (index * 3 + 1) * 60_000).toISOString(),
      momentId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      url: `https://clips.twitch.tv/${clipId}`,
    })
  })
}

/** Le curseur de la fausse gateway est la position dans le fil : `p40` pour la troisième page. */
function decodeCursor(cursor: null | string): number | undefined {
  if (cursor === null) {
    return 0
  }

  const match = /^p(\d+)$/.exec(cursor)

  return match ? Number(match[1]) : undefined
}
