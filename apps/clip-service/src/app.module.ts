import { type DynamicModule, Module } from '@nestjs/common'

import { ClipsModule } from './clips/clips.module'
import { type ClipServiceConfig } from './config'
import { ConfigModule } from './config.module'
import { HealthController } from './health.controller'
import { NatsModule } from './nats/nats.module'

@Module({})
export class AppModule {
  static forRoot(config: ClipServiceConfig): DynamicModule {
    return {
      controllers: [HealthController],
      imports: [ConfigModule.forRoot(config), ClipsModule, NatsModule],
      module: AppModule,
    }
  }
}
