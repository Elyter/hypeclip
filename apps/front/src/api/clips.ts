import {
  type ClipListRequest,
  type ClipListResponse,
  clipListResponseSchema,
} from '@hypeclip/contracts'

import { getJson } from './client'

/** Nombre de clips par page du fil (US8). */
export const CLIP_PAGE_SIZE = 20

export interface ClipPageRequest {
  /** Login de la chaîne ; absent, le fil global. */
  readonly channelLogin?: string
  /** Le `nextCursor` de la page précédente ; absent, la première page. */
  readonly cursor?: string
  readonly signal?: AbortSignal
}

/**
 * Une page du fil, via `GET /clips` de la gateway. La réponse est validée avec le contrat :
 * une url de clip qui ne mène pas à Twitch fait échouer la page au lieu de finir dans un lien.
 */
export async function fetchClipPage({
  channelLogin,
  cursor,
  signal,
}: ClipPageRequest): Promise<ClipListResponse> {
  // Les paramètres de `GET /clips` sont ceux de la requête NATS `clip.list`, relayée par la gateway.
  const request: ClipListRequest = { channelLogin, cursor, limit: CLIP_PAGE_SIZE }
  const body = await getJson(
    '/clips',
    { channelLogin: request.channelLogin, cursor: request.cursor, limit: String(request.limit) },
    signal,
  )

  return clipListResponseSchema.parse(body)
}
