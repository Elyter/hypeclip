import type { ChatMessageReceived } from '@hypeclip/contracts'

import { Logger } from '@nestjs/common'

import type { ChannelListener } from '../../listening/channel-listener'
import type { LiveChannel } from '../../listening/lease-store'
import type { LiveChannelSource } from '../../listening/live-channels'
import type { ReplayScenario } from './replay-file'

import { playReplay } from './replay-player'

export interface ReplayListenerOptions {
  publish: (message: ChatMessageReceived) => void
  scenario: ReplayScenario
  scenarioName: string
  speed: number
}

interface Run {
  abort: AbortController
  done: Promise<void>
}

/**
 * Rejoue le scénario quand l'instance reçoit le bail de sa chaîne. Une seule instance le rejoue :
 * avec plusieurs répliques, les autres n'ont rien à faire. Si l'instance qui rejoue disparaît,
 * la suivante recommence le scénario au début.
 */
export class ReplayListener implements ChannelListener {
  private error: Error | undefined
  private readonly logger = new Logger(ReplayListener.name)
  private readonly runs = new Map<string, Run>()

  constructor(private readonly options: ReplayListenerOptions) {}

  failure(): Error | undefined {
    return this.error
  }

  start(channel: LiveChannel): void {
    if (channel.id !== this.options.scenario.channelId || this.runs.has(channel.id)) {
      return
    }

    const abort = new AbortController()

    this.runs.set(channel.id, { abort, done: this.run(abort.signal) })
  }

  async stop(channelId: string): Promise<void> {
    const run = this.runs.get(channelId)

    this.runs.delete(channelId)
    run?.abort.abort()
    await run?.done
  }

  private async run(signal: AbortSignal): Promise<void> {
    const { publish, scenario, scenarioName, speed } = this.options

    this.logger.log(
      `Replay « ${scenarioName} » : ${scenario.messages.length} messages, chaîne ${scenario.channelId}, vitesse x${speed}`,
    )

    try {
      const sent = await playReplay({
        onMessage: publish,
        scenario,
        scenarioName,
        signal,
        speed,
      })

      this.logger.log(
        signal.aborted
          ? `Replay interrompu après ${sent} messages`
          : `Replay terminé : ${sent} messages publiés`,
      )
    } catch (error) {
      this.error =
        error instanceof Error ? error : new Error('Le replay a échoué', { cause: error })
      this.logger.error('Le replay a échoué', this.error.stack)
    }
  }
}

/** La seule chaîne « en live » en mode replay : celle du scénario. */
export class ReplayLiveChannelSource implements LiveChannelSource {
  constructor(private readonly scenario: ReplayScenario) {}

  list(): Promise<LiveChannel[]> {
    return Promise.resolve([{ id: this.scenario.channelId, login: this.scenario.channelLogin }])
  }
}
