import { Module } from '@nestjs/common'

import { CLOCK, systemClock } from '../clips/clip-creator'
import { PrismaModule } from '../prisma/prisma.module'
import { CLIP_VOTES, PrismaClipVotes } from './clip-votes'
import { VotesController } from './votes.controller'

@Module({
  controllers: [VotesController],
  imports: [PrismaModule],
  providers: [
    { provide: CLIP_VOTES, useClass: PrismaClipVotes },
    { provide: CLOCK, useValue: systemClock },
  ],
})
export class VotesModule {}
