import { type DynamicModule, Module } from '@nestjs/common'

import { AuthModule } from './auth/auth.module'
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
      imports: [ConfigModule.forRoot(config), AuthModule, TokensModule, UsersModule],
      module: AppModule,
    }
  }
}
