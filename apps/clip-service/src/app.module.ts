import { type DynamicModule, Module } from '@nestjs/common'

import { ChannelsModule } from './channels/channels.module'
import { ClipsModule } from './clips/clips.module'
import { type ClipServiceConfig } from './config'
import { ConfigModule } from './config.module'
import { HealthController } from './health.controller'
import { NatsModule } from './nats/nats.module'
import { RedisModule } from './redis/redis.module'
import { VotesModule } from './votes/votes.module'

@Module({})
export class AppModule {
  static forRoot(config: ClipServiceConfig): DynamicModule {
    return {
      controllers: [HealthController],
      imports: [
        ConfigModule.forRoot(config),
        ChannelsModule,
        ClipsModule,
        NatsModule,
        RedisModule,
        VotesModule,
      ],
      module: AppModule,
    }
  }
}
