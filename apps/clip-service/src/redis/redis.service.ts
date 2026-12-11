import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'
import { Redis } from 'ioredis'

import { CLIP_SERVICE_CONFIG, type ClipServiceConfig } from '../config'

/** Connexion Redis de clip-service (verrous de création). */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  /** Sans file d'attente hors ligne : une commande échoue tout de suite si Redis est coupé. */
  readonly client: Redis
  private lastError: Error | undefined
  private readonly logger = new Logger(RedisService.name)

  constructor(@Inject(CLIP_SERVICE_CONFIG) config: ClipServiceConfig) {
    this.client = new Redis(config.redisUrl, {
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
