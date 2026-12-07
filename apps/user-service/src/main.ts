import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'
import { loadConfig } from './config'
import { natsOptions } from './nats'

async function bootstrap() {
  const config = loadConfig()
  const app = await NestFactory.create(AppModule.forRoot(config))

  // Application hybride : microservice NATS pour les autres services, HTTP pour /health.
  app.connectMicroservice(natsOptions(config.natsUrl), { inheritAppConfig: true })
  // SIGTERM (docker compose stop) : termine les requêtes en cours puis ferme NATS et Postgres.
  app.enableShutdownHooks()

  await app.startAllMicroservices()
  await app.listen(config.port, config.host)
}

void bootstrap()
