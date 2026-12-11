import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common'
import { PrismaPg } from '@prisma/adapter-pg'

import { CLIP_SERVICE_CONFIG, type ClipServiceConfig } from '../config'
import { PrismaClient } from '../generated/prisma/client'

/** Schéma Postgres de clip-service. Aucun autre service n'y a accès (rôle clip_svc). */
export const CLIP_SCHEMA = 'clip'

@Injectable()
export class PrismaService extends PrismaClient implements OnApplicationShutdown {
  constructor(@Inject(CLIP_SERVICE_CONFIG) config: ClipServiceConfig) {
    // Sans l'option `schema`, le client préfixe les tables par `public`, interdit au rôle.
    super({
      adapter: new PrismaPg({ connectionString: config.databaseUrl }, { schema: CLIP_SCHEMA }),
    })
  }

  // Après beforeApplicationShutdown, où les jobs en cours finissent : ils écrivent encore en base.
  async onApplicationShutdown() {
    await this.$disconnect()
  }
}
