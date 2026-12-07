import { type INestApplication } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'

export const SWAGGER_PATH = 'docs'

/**
 * Publie la documentation Swagger sur /docs, et le document OpenAPI sur /docs-json. Les
 * paramètres et les réponses sont décrits par les schémas zod (`@Query({ schema })`,
 * `standardSchema`) : la documentation suit les contrats sans être réécrite à la main.
 */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Hypeclip')
    .setDescription(
      "API HTTP de la gateway, point d'entrée unique du front. Les routes marquées d'un cadenas " +
        'demandent un access token émis par user-service (`Authorization: Bearer <jwt>`).',
    )
    .setVersion('0.0.0')
    .addBearerAuth({ bearerFormat: 'JWT', scheme: 'bearer', type: 'http' })
    .build()

  SwaggerModule.setup(SWAGGER_PATH, app, () => SwaggerModule.createDocument(app, config), {
    jsonDocumentUrl: `${SWAGGER_PATH}-json`,
  })
}
