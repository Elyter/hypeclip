import {
  type ClipListResponse,
  parseResponse,
  requestSubjects,
  type ResponsePayload,
} from '@hypeclip/contracts'
import { Controller, Inject } from '@nestjs/common'
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices'

import { parseRpcRequest } from '../rpc'
import { decodeCursor, encodeCursor } from './clip-cursor'
import { CLIP_FEED, type ClipFeed } from './clip-feed'

/** Requêtes NATS sur les clips. Les sujets et leurs contrats sont dans @hypeclip/contracts. */
@Controller()
export class ClipsController {
  constructor(@Inject(CLIP_FEED) private readonly feed: ClipFeed) {}

  /** Une page du fil : `limit` clips au plus, et le curseur de la suivante s'il en reste. */
  @MessagePattern(requestSubjects.clipList)
  async list(@Payload() data: unknown): Promise<ResponsePayload<'clip.list'>> {
    const { channelLogin, cursor, limit } = parseRpcRequest(requestSubjects.clipList, data)
    const after = cursor === undefined ? undefined : decodeCursor(cursor)

    if (after === null) {
      throw new RpcException({
        code: 'INVALID_REQUEST',
        issues: [{ message: 'Curseur illisible', path: 'cursor' }],
        subject: requestSubjects.clipList,
      })
    }

    // Un clip de plus que demandé : s'il existe, il y a une page suivante.
    const clips = await this.feed.listConfirmed({ after, channelLogin, take: limit + 1 })
    const page = clips.slice(0, limit)
    const last = page.at(-1)
    const response: ClipListResponse = {
      clips: page,
      nextCursor:
        clips.length > limit && last
          ? encodeCursor({ clipId: last.clipId, confirmedAt: new Date(last.confirmedAt) })
          : null,
    }

    // Validée avant l'envoi : une donnée hors contrat ne part pas vers la gateway.
    return parseResponse(requestSubjects.clipList, response)
  }
}
