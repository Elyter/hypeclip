import { type DynamicModule, Module } from '@nestjs/common'

import { type UserServiceConfig } from './config'
import { ConfigModule } from './config.module'
import { HealthController } from './health.controller'
import { TokensModule } from './tokens/tokens.module'
import { UsersModule } from './users/users.module'

@Module({})
export class AppModule {
  static forRoot(config: UserServiceConfig): DynamicModule {
    return {
      controllers: [HealthController],
      imports: [ConfigModule.forRoot(config), TokensModule, UsersModule],
      module: AppModule,
    }
  }
}
