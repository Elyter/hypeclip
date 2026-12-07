import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'
import { loadConfig } from './config'
import { natsOptions } from './nats-transport'

async function bootstrap() {
  const config = loadConfig()
  const app = await NestFactory.create(AppModule.forRoot(config))

  // Application hybride : requêtes NATS (clip.list) par le transport Nest, HTTP pour /health.
  // Les événements (moment.detected, clip.*) passent par NatsService, en JSON brut.
  app.connectMicroservice(natsOptions(config.natsUrl), { inheritAppConfig: true })
  // SIGTERM (docker compose stop) : finit les jobs en cours, puis ferme NATS, Redis et Postgres.
  app.enableShutdownHooks()

  await app.startAllMicroservices()
  await app.listen(config.port, config.host)
}

void bootstrap()
