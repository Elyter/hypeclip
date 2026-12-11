import { type INestApplication, StandardSchemaValidationPipe } from '@nestjs/common'

import { type GatewayConfig } from './config'
import { setupSwagger } from './swagger'

/** Ce que main.ts applique à l'application, partagé avec les tests. */
export function configureApp(
  app: INestApplication,
  config: Pick<GatewayConfig, 'corsOrigins' | 'swagger'>,
): void {
  // credentials : le front envoie le cookie de session à /auth/refresh et /auth/logout (US1).
  // `Retry-After` n'est pas lisible par le front sans être exposé : il en a besoin sur un 429.
  app.enableCors({
    credentials: true,
    exposedHeaders: ['Retry-After'],
    origin: config.corsOrigins,
  })
  // Valide (et convertit) chaque paramètre déclaré avec un schéma : `@Query({ schema })`.
  // Une valeur invalide reçoit 400 avec le détail des champs.
  app.useGlobalPipes(new StandardSchemaValidationPipe())
  // SIGTERM (docker compose stop) : termine les requêtes en cours puis ferme la connexion NATS.
  app.enableShutdownHooks()

  if (config.swagger) {
    setupSwagger(app)
  }
}
