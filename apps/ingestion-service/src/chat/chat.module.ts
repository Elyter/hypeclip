import type { ChatMessageReceived } from '@hypeclip/contracts'

import { Module } from '@nestjs/common'

import { INGESTION_CONFIG, type IngestionConfig } from '../config/ingestion-config'
import { CHANNEL_LISTENER, type ChannelListener } from '../listening/channel-listener'
import { LEASE_STORE } from '../listening/lease-store'
import { ListeningService } from '../listening/listening.service'
import { LIVE_CHANNEL_SOURCE, type LiveChannelSource } from '../listening/live-channels'
import { RedisLeaseStore } from '../listening/redis-lease-store'
import { RedisLiveChannelSource } from '../listening/redis-live-channels'
import { NatsModule } from '../nats/nats.module'
import { NatsService } from '../nats/nats.service'
import { RedisModule } from '../redis/redis.module'
import { RedisService } from '../redis/redis.service'
import { TwitchChatListener } from '../twitch/twitch-chat-listener'
import { ChatSourceService } from './chat-source.service'
import { loadReplay, type ReplayScenario } from './replay/replay-file'
import { ReplayListener, ReplayLiveChannelSource } from './replay/replay-listener'

const REPLAY_SCENARIO = Symbol('REPLAY_SCENARIO')

/** Sans source de chat, rien n'est écouté. */
const idleSource: LiveChannelSource = { list: () => Promise.resolve([]) }
const idleListener: ChannelListener = {
  failure: () => {},
  start: () => {},
  stop: () => Promise.resolve(),
}

@Module({
  exports: [ChatSourceService, NatsModule, RedisModule],
  imports: [NatsModule, RedisModule],
  providers: [
    ChatSourceService,
    ListeningService,
    { provide: LEASE_STORE, useClass: RedisLeaseStore },
    {
      inject: [INGESTION_CONFIG],
      // Chargé avant le démarrage : un scénario inconnu fait échouer le service tout de suite.
      provide: REPLAY_SCENARIO,
      useFactory: async (config: IngestionConfig) =>
        config.chatSource === 'replay' ? loadReplay(config.replayScenario) : undefined,
    },
    {
      inject: [INGESTION_CONFIG, REPLAY_SCENARIO, RedisService],
      provide: LIVE_CHANNEL_SOURCE,
      useFactory: (
        config: IngestionConfig,
        scenario: ReplayScenario | undefined,
        redis: RedisService,
      ): LiveChannelSource => {
        if (config.chatSource === 'replay' && scenario) {
          return new ReplayLiveChannelSource(scenario)
        }

        return config.chatSource === 'twitch' ? new RedisLiveChannelSource(redis) : idleSource
      },
    },
    {
      inject: [INGESTION_CONFIG, REPLAY_SCENARIO, NatsService],
      provide: CHANNEL_LISTENER,
      useFactory: (
        config: IngestionConfig,
        scenario: ReplayScenario | undefined,
        nats: NatsService,
      ): ChannelListener => {
        const publish = (message: ChatMessageReceived) => {
          nats.publish('chat.message.received', message)
        }

        if (config.chatSource === 'replay' && scenario) {
          return new ReplayListener({
            publish,
            scenario,
            scenarioName: config.replayScenario,
            speed: config.replaySpeed,
          })
        }

        return config.chatSource === 'twitch' ? new TwitchChatListener({ publish }) : idleListener
      },
    },
  ],
})
export class ChatModule {}
