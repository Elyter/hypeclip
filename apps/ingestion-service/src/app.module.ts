import { Module } from '@nestjs/common'

import { ChatModule } from './chat/chat.module'
import { ConfigModule } from './config/config.module'
import { HealthController } from './health.controller'

@Module({
  controllers: [HealthController],
  imports: [ConfigModule, ChatModule],
})
export class AppModule {}
