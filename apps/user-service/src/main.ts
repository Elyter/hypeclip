import { NestFactory } from '@nestjs/core'

import { AppModule } from './app.module'

const DEFAULT_PORT = 3010

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  await app.listen(process.env.PORT ?? DEFAULT_PORT)
}

void bootstrap()
