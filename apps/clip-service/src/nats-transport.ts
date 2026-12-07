import { type NatsOptions, Transport } from '@nestjs/microservices'

/** Groupe de file NATS : avec plusieurs réplicas, chaque requête n'est traitée que par l'un d'eux. */
export const NATS_QUEUE = 'clip-service'

/** Options du microservice NATS de clip-service. */
export function natsOptions(natsUrl: string): NatsOptions {
  return {
    // gracefulShutdown : à l'arrêt, se désabonne puis termine les requêtes en cours.
    options: { gracefulShutdown: true, queue: NATS_QUEUE, servers: [natsUrl] },
    transport: Transport.NATS,
  }
}
