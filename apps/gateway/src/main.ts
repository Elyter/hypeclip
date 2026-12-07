import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'
import { loadConfig } from './config'
import { configureApp } from './configure-app'

async function bootstrap() {
  const config = loadConfig()
  const app = await NestFactory.create(AppModule.forRoot(config))

  configureApp(app, config)
  await app.listen(config.port, config.host)
}

void bootstrap()
