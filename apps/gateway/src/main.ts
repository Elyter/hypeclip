import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'
import { loadConfig } from './config'
import { configureApp } from './configure-app'

async function bootstrap() {
  const config = loadConfig()
  const app = await NestFactory.create(AppModule.forRoot(config))

  if (config.jwtPublicKeys.length === 0) {
    new Logger('Gateway').warn(
      'JWT_PUBLIC_KEY absente : les routes protégées répondront 401 (docs/gateway.md)',
    )
  }

  configureApp(app, config)
  await app.listen(config.port, config.host)
}

void bootstrap()
