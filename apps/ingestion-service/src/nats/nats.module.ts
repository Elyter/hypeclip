import { Module } from '@nestjs/common'

import { NatsService } from './nats.service'

@Module({
  exports: [NatsService],
  providers: [NatsService],
})
export class NatsModule {}
