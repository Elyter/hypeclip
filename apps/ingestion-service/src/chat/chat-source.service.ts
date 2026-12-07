import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common'

import { INGESTION_CONFIG, type IngestionConfig } from '../config/ingestion-config'
import { NatsService } from '../nats/nats.service'
import { loadReplay } from './replay/replay-file'
import { playReplay } from './replay/replay-player'

/** Choisit la source du chat (CHAT_SOURCE) et publie ses messages sur NATS. */
@Injectable()
export class ChatSourceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly abort = new AbortController()
  private readonly logger = new Logger(ChatSourceService.name)
  private replay: Promise<void> | undefined
  private replayError: Error | undefined

  constructor(
    @Inject(INGESTION_CONFIG) private readonly config: IngestionConfig,
    private readonly nats: NatsService,
  ) {}

  /** Erreur qui a arrêté le replay avant la fin. La santé la remonte. */
  failure(): Error | undefined {
    return this.replayError
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.chatSource !== 'replay') {
      this.logger.log('Aucune source de chat (CHAT_SOURCE non défini) : rien à ingérer')

      return
    }

    // On échoue au démarrage plutôt qu'en silence : un scénario inconnu ou NATS absent se voit tout de suite.
    const scenario = await loadReplay(this.config.replayScenario)

    await this.nats.connect()
    this.logger.log(
      `Replay « ${this.config.replayScenario} » : ${scenario.messages.length} messages, ` +
        `chaîne ${scenario.channelId}, vitesse x${this.config.replaySpeed}`,
    )

    // En arrière-plan : le service reste joignable (santé) pendant que le chat est rejoué.
    this.replay = this.runReplay(scenario)
  }

  onApplicationShutdown(): void {
    this.abort.abort()
  }

  /** Se résout quand le replay est terminé ou interrompu. Utile aux tests. */
  async waitForReplay(): Promise<void> {
    await this.replay
  }

  private async runReplay(scenario: Awaited<ReturnType<typeof loadReplay>>): Promise<void> {
    try {
      const sent = await playReplay({
        onMessage: (message) => {
          this.nats.publish('chat.message.received', message)
        },
        scenario,
        scenarioName: this.config.replayScenario,
        signal: this.abort.signal,
        speed: this.config.replaySpeed,
      })

      this.logger.log(`Replay terminé : ${sent} messages publiés`)
    } catch (error) {
      this.replayError =
        error instanceof Error ? error : new Error('Le replay a échoué', { cause: error })
      this.logger.error('Le replay a échoué', error)
    }
  }
}
