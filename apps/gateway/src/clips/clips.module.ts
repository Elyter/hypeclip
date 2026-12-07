import { Module } from '@nestjs/common'

import { ClipsController } from './clips.controller'

@Module({ controllers: [ClipsController] })
export class ClipsModule {}
