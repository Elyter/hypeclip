import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'
import { loadConfig } from './config'

async function bootstrap() {
  const config = loadConfig()
  const app = await NestFactory.create(AppModule.forRoot(config))
  // SIGTERM (docker compose stop) : plus de nouveau moment, fin des jobs en cours (10 s avant le
  // SIGKILL de Compose), puis fermeture de NATS, Redis et Postgres.
  app.enableShutdownHooks()
  await app.listen(config.port, config.host)
}

void bootstrap()
