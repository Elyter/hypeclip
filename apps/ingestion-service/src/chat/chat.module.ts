import { Module } from '@nestjs/common'

import { NatsModule } from '../nats/nats.module'
import { ChatSourceService } from './chat-source.service'

@Module({
  exports: [ChatSourceService, NatsModule],
  imports: [NatsModule],
  providers: [ChatSourceService],
})
export class ChatModule {}
