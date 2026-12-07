import { clipListResponseSchema, requestSubjects, type ResponsePayload } from '@hypeclip/contracts'
import { Controller, Get, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiGatewayTimeoutResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'

import { Public } from '../auth/decorators'
import { NatsRequester } from '../nats/nats-requester'
import { type ListClipsQuery, listClipsQuerySchema } from './list-clips.query'

/** Le fil des clips (US8), relayé vers clip-service par la requête NATS `clip.list`. */
@ApiTags('clips')
@Controller('clips')
export class ClipsController {
  constructor(private readonly nats: NatsRequester) {}

  @ApiBadRequestResponse({ description: 'Paramètres invalides, ou curseur refusé par le service' })
  @ApiGatewayTimeoutResponse({ description: "clip-service n'a pas répondu à temps" })
  @ApiOkResponse({ standardSchema: clipListResponseSchema })
  @ApiOperation({
    description:
      'Du plus récent au plus ancien. Pour la page suivante, renvoyer le `nextCursor` reçu ; ' +
      'il vaut `null` sur la dernière page. Route publique, limitée en débit par adresse IP.',
    summary: "Une page du fil des clips, global ou d'une chaîne",
  })
  @ApiServiceUnavailableResponse({ description: 'clip-service ou NATS indisponible' })
  @ApiTooManyRequestsResponse({ description: 'Trop de requêtes depuis cette adresse' })
  @Get()
  @Public()
  list(
    @Query({ schema: listClipsQuerySchema }) query: ListClipsQuery,
  ): Promise<ResponsePayload<'clip.list'>> {
    return this.nats.request(requestSubjects.clipList, query)
  }
}
