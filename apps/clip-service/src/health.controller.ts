import { Controller, Get } from '@nestjs/common'

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return { service: 'clip-service', status: 'ok' }
  }
}
