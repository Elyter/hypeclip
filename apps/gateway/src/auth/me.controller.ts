import { Controller, Get } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'

import { CurrentUser } from './decorators'
import { type AccessTokenClaims, accessTokenClaimsSchema } from './tokens'

@ApiBearerAuth()
@ApiTags('auth')
@Controller('me')
export class MeController {
  @ApiOkResponse({ standardSchema: accessTokenClaimsSchema })
  @ApiOperation({
    description: 'Ouvert à tout utilisateur connecté, quel que soit son rôle.',
    summary: "L'utilisateur du token : son identifiant et son rôle",
  })
  @ApiUnauthorizedResponse({ description: 'Token manquant ou invalide' })
  @Get()
  me(@CurrentUser() user: AccessTokenClaims): AccessTokenClaims {
    return user
  }
}
