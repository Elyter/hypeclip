import { Controller, Get } from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'

import { Public } from './auth/decorators'

/** Healthcheck de Compose : ni token ni limite de débit. */
@ApiExcludeController()
@Controller('health')
@Public()
@SkipThrottle()
export class HealthController {
  @Get()
  check() {
    return { service: 'gateway', status: 'ok' }
  }
}
