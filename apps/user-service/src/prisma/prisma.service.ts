import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common'
import { PrismaPg } from '@prisma/adapter-pg'

import { USER_SERVICE_CONFIG, type UserServiceConfig } from '../config'
import { PrismaClient } from '../generated/prisma/client'

/** Schéma Postgres de user-service. Aucun autre service n'y a accès (rôle identity_svc). */
export const IDENTITY_SCHEMA = 'identity'

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(USER_SERVICE_CONFIG) config: UserServiceConfig) {
    // Sans l'option `schema`, le client préfixe les tables par `public`, interdit au rôle.
    super({
      adapter: new PrismaPg({ connectionString: config.databaseUrl }, { schema: IDENTITY_SCHEMA }),
    })
  }

  async onModuleDestroy() {
    await this.$disconnect()
  }
}
