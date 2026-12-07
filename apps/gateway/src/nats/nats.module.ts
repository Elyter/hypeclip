import { type DynamicModule, Module } from '@nestjs/common'
import { ClientsModule, Transport } from '@nestjs/microservices'

import { NATS_CLIENT, NatsRequester } from './nats-requester'

/** Client NATS de la gateway : relaie les requêtes HTTP vers les services. */
@Module({})
export class NatsModule {
  static forRoot(options: { natsUrl: string }): DynamicModule {
    return {
      exports: [NatsRequester],
      global: true,
      imports: [
        ClientsModule.register([
          {
            name: NATS_CLIENT,
            options: { servers: [options.natsUrl] },
            transport: Transport.NATS,
          },
        ]),
      ],
      module: NatsModule,
      providers: [NatsRequester],
    }
  }
}
