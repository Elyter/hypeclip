import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'
import { Redis } from 'ioredis'

import { INGESTION_CONFIG, type IngestionConfig } from '../config/ingestion-config'

/** Connexion Redis de l'ingestion : baux des chaînes et liste des instances. */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  /** Sans file d'attente hors ligne : une commande échoue tout de suite si Redis est coupé. */
  readonly client: Redis
  private lastError: Error | undefined
  private readonly logger = new Logger(RedisService.name)

  constructor(@Inject(INGESTION_CONFIG) config: IngestionConfig) {
    // Sans REDIS_URL (pas de source de chat), le client n'est jamais connecté : lazyConnect.
    this.client = new Redis(config.redisUrl ?? 'redis://127.0.0.1:6379', {
      // Une commande sans réponse échoue au bout de 2 s : une connexion à moitié ouverte ne doit pas
      // bloquer un tour de coordination (et l'arrêt du service) pendant que les baux expirent.
      commandTimeout: 2000,
      enableOfflineQueue: false,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    })
    // Sans écouteur, une erreur de connexion ferait tomber le processus. La santé la remonte.
    this.client.on('error', (error: Error) => {
      this.lastError = error
      this.logger.warn(`Redis : ${error.message}`)
    })
  }

  /** Attend que Redis soit prêt (mot de passe accepté). Lève une erreur sinon : démarrage refusé. */
  async connect(): Promise<void> {
    if (this.client.status !== 'wait') {
      return
    }

    try {
      await this.client.connect()
    } catch (error) {
      // ioredis ne dit que « Connection is closed » : la vraie cause (WRONGPASS...) est dans le dernier événement `error`.
      const cause = this.lastError ?? (error as Error)

      throw new Error(`Redis inaccessible : ${cause.message}`, { cause })
    }

    this.logger.log('Connecté à Redis')
  }

  /** Erreur tant que Redis n'est pas prêt : coupé, en reconnexion ou mot de passe refusé. */
  failure(): Error | undefined {
    return this.client.status === 'ready'
      ? undefined
      : new Error(`Redis indisponible (${this.client.status})`)
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status === 'ready') {
      await this.client.quit()
    } else {
      this.client.disconnect()
    }
  }
}
