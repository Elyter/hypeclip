import { TwitchClient } from '@hypeclip/twitch'
import { Logger, Module } from '@nestjs/common'

import { CLIP_SERVICE_CONFIG, type ClipServiceConfig } from '../config'

/** Un seul client Twitch par processus : il garde et renouvelle le token du compte bot. */
@Module({
  exports: [TwitchClient],
  providers: [
    {
      inject: [CLIP_SERVICE_CONFIG],
      provide: TwitchClient,
      useFactory: (config: ClipServiceConfig) => {
        const logger = new Logger('TwitchClient')

        return new TwitchClient({
          ...config.twitch,
          // Le nouveau token ne vit qu'en mémoire : après un redémarrage, celui de l'env est réutilisé.
          onRefreshToken: () => {
            logger.warn(
              'Twitch a changé le refresh token du bot : mettre à jour TWITCH_BOT_REFRESH_TOKEN',
            )
          },
        })
      },
    },
  ],
})
export class TwitchModule {}
