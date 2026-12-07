import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'
import { loadConfig } from './config'

async function bootstrap() {
  const config = loadConfig()
  const app = await NestFactory.create(AppModule.forRoot(config))
  // SIGTERM (docker compose stop) : finit les jobs en cours, puis ferme NATS, Redis et Postgres.
  app.enableShutdownHooks()
  await app.listen(config.port, config.host)
}

void bootstrap()
