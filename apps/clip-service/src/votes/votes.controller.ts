import { parseResponse, requestSubjects, type ResponsePayload } from '@hypeclip/contracts'
import { Controller, Inject } from '@nestjs/common'
import { MessagePattern, Payload } from '@nestjs/microservices'

import { CLOCK, type Clock } from '../clips/clip-creator'
import { parseRpcRequest } from '../rpc'
import { CLIP_VOTES, type ClipVotes } from './clip-votes'
import { rankTrending, TRENDING_CANDIDATES, TRENDING_WINDOW_MS } from './trending'

/**
 * Votes et clips tendance (US14). La gateway vérifie que l'utilisateur est connecté et prend
 * son identifiant dans le JWT : `userId` n'est jamais fourni par le navigateur.
 */
@Controller()
export class VotesController {
  constructor(
    @Inject(CLIP_VOTES) private readonly votes: ClipVotes,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @MessagePattern(requestSubjects.clipTrending)
  async trending(@Payload() data: unknown): Promise<ResponsePayload<'clip.trending'>> {
    const { limit } = parseRpcRequest(requestSubjects.clipTrending, data)
    const now = this.clock.now()
    const clips = await this.votes.recentWithScores(
      new Date(now.getTime() - TRENDING_WINDOW_MS),
      TRENDING_CANDIDATES,
    )

    return parseResponse(requestSubjects.clipTrending, { clips: rankTrending(clips, now, limit) })
  }

  @MessagePattern(requestSubjects.clipVote)
  async vote(@Payload() data: unknown): Promise<ResponsePayload<'clip.vote'>> {
    const { clipId, userId, value } = parseRpcRequest(requestSubjects.clipVote, data)

    return parseResponse(requestSubjects.clipVote, {
      score: await this.votes.vote(clipId, userId, value),
    })
  }
}
