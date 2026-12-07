import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'

const DEFAULT_PORT = 3020
// Loopback par défaut : HOST=0.0.0.0 seulement dans les conteneurs.
const DEFAULT_HOST = '127.0.0.1'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  // Ferme proprement NATS (drain) et arrête le replay quand le service reçoit SIGTERM.
  app.enableShutdownHooks()
  // Une variable par service : PORT serait partagé par tous les services lancés depuis le même shell.
  const port = Number.parseInt(process.env.INGESTION_SERVICE_PORT ?? '', 10) || DEFAULT_PORT
  const host = process.env.HOST?.trim() || DEFAULT_HOST
  await app.listen(port, host)
}

void bootstrap()
