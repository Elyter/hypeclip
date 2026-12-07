import { Controller, Get } from '@nestjs/common'

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return { service: 'ingestion-service', status: 'ok' }
  }
}
