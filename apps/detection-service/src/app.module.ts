import { Module } from '@nestjs/common'

import { ConfigModule } from './config/config.module'
import { DetectionModule } from './detection/detection.module'
import { HealthController } from './health.controller'
import { NatsModule } from './nats/nats.module'

@Module({
  controllers: [HealthController],
  imports: [ConfigModule, DetectionModule, NatsModule],
})
export class AppModule {}
