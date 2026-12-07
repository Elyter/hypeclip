import { redisTtlSeconds } from '@hypeclip/redis-keys'
import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import { setTimeout as sleep } from 'node:timers/promises'

import { INGESTION_CONFIG, type IngestionConfig } from '../config/ingestion-config'
import { CHANNEL_LISTENER, type ChannelListener } from './channel-listener'
import { LEASE_STORE, type LeaseStore, type LiveChannel } from './lease-store'
import { LIVE_CHANNEL_SOURCE, type LiveChannelSource } from './live-channels'
import { planTick } from './plan'

export const LISTENING_OPTIONS = Symbol('LISTENING_OPTIONS')

export interface ListeningOptions {
  /** Horloge en ms. Remplacée par une horloge virtuelle dans les tests. */
  clock?: () => number
  /** Intervalle de la garde, qui tourne sur son propre minuteur : un tour bloqué ne la retarde pas. */
  fenceCheckMs?: number
  /** Après ce délai sans renouvellement réussi, on arrête d'écouter : le bail va expirer. */
  fenceMs?: number
  /** Délai entre deux tours. Bail 10 s : une instance arrêtée est remplacée en 10 s + un tour. */
  intervalMs?: number
}

const TTL_MS = redisTtlSeconds.ingestionLease * 1000
const DEFAULT_INTERVAL_MS = 3000
// Marge de 2 s avant l'expiration du bail : on cesse d'écouter avant qu'une autre instance le prenne.
const DEFAULT_FENCE_MS = TTL_MS - 2000
// Garde + intervalle de contrôle (8 s + 1 s) restent sous les 10 s du bail.
const DEFAULT_FENCE_CHECK_MS = 1000

/**
 * Garantit qu'une chaîne en live est écoutée par une seule instance, et que les chaînes sont
 * réparties à une chaîne près. Principe, à chaque tour :
 *
 * 1. signaler que l'instance est vivante, puis prolonger ses baux ;
 * 2. lire les chaînes en live, les instances vivantes et les titulaires des baux ;
 * 3. rendre ce qui dépasse la part de l'instance, ou prendre des chaînes libres (voir `planTick`).
 *
 * Un bail dure 10 s et n'est jamais pris tant qu'il vit : une instance arrêtée sans prévenir perd ses
 * chaînes en 10 s, reprises au tour suivant (3 s), donc en 13 s au plus (US5 : 15 s).
 *
 * L'écoute d'une chaîne s'arrête dès que son bail est perdu, ou n'a pas pu être renouvelé depuis
 * `fenceMs` (Redis injoignable) : on préfère ne plus écouter que d'écouter à deux.
 */
@Injectable()
export class ListeningService {
  private readonly abort = new AbortController()
  private readonly clock: () => number
  private readonly fenceCheckMs: number
  private readonly fenceMs: number
  private fenceTimer: NodeJS.Timeout | undefined
  private readonly held = new Map<string, { login: string; renewedAt: number }>()
  private readonly instanceId: string
  private readonly intervalMs: number
  private lastSuccessAt: number
  private readonly logger = new Logger(ListeningService.name)
  private loop: Promise<void> | undefined

  constructor(
    @Inject(INGESTION_CONFIG) config: IngestionConfig,
    @Inject(LEASE_STORE) private readonly store: LeaseStore,
    @Inject(LIVE_CHANNEL_SOURCE) private readonly source: LiveChannelSource,
    @Inject(CHANNEL_LISTENER) private readonly listener: ChannelListener,
    @Optional() @Inject(LISTENING_OPTIONS) options: ListeningOptions = {},
  ) {
    this.clock = options.clock ?? (() => Date.now())
    this.fenceCheckMs = options.fenceCheckMs ?? DEFAULT_FENCE_CHECK_MS
    this.fenceMs = options.fenceMs ?? DEFAULT_FENCE_MS
    this.instanceId = config.instanceId
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS
    this.lastSuccessAt = this.clock()
  }

  /** Erreur si l'instance ne coordonne plus (Redis injoignable depuis un bail) ou si une écoute a échoué. */
  failure(): Error | undefined {
    const silentMs = this.clock() - this.lastSuccessAt

    if (silentMs > TTL_MS) {
      return new Error(
        `Baux des chaînes non renouvelés depuis ${Math.round(silentMs / 1000)} s : écoute suspendue`,
      )
    }

    return this.listener.failure()
  }

  /** Chaînes écoutées par cette instance, triées. */
  heldChannels(): string[] {
    return [...this.held.keys()].toSorted((a, b) => a.localeCompare(b))
  }

  /** Premier tour, attendu : Redis injoignable se voit au démarrage. Les suivants tournent seuls. */
  async start(): Promise<void> {
    await this.tick(true)
    // Sur son propre minuteur : si Redis ne répond plus, le tour en cours ne rend jamais la main,
    // et la garde doit quand même couper l'écoute avant l'expiration du bail.
    this.fenceTimer = setInterval(() => {
      this.fence().catch((error: unknown) => {
        this.logger.error(`Garde des baux en échec : ${(error as Error).message}`)
      })
    }, this.fenceCheckMs)
    this.fenceTimer.unref()
    this.loop = this.run()
  }

  /** Arrête les écoutes et rend les baux : les autres instances reprennent sans attendre 10 s. */
  async stop(): Promise<void> {
    this.abort.abort()
    clearInterval(this.fenceTimer)
    await this.loop

    for (const channelId of this.held.keys()) {
      await this.drop(channelId, true)
    }

    try {
      await this.store.leave(this.instanceId)
    } catch (error) {
      this.logger.warn(`Instance non retirée de la liste : ${(error as Error).message}`)
    }
  }

  /** Un tour de coordination. Public pour les tests. */
  async tick(strict = false): Promise<void> {
    try {
      await this.coordinate()
      this.lastSuccessAt = this.clock()
    } catch (error) {
      if (strict) {
        throw error
      }

      this.logger.warn(`Tour de coordination échoué : ${(error as Error).message}`)
    }

    await this.fence()
  }

  /** Prend des chaînes libres, dans l'ordre, jusqu'à `quota` écoutes démarrées. */
  private async acquireFree(candidates: LiveChannel[], quota: number): Promise<void> {
    let acquired = 0

    for (const channel of candidates) {
      if (acquired >= quota) {
        break
      }

      const leaseAt = this.clock()

      // Une écoute qui n'a pas pu démarrer ne compte pas : l'instance essaie la chaîne suivante.
      if (
        (await this.store.acquire(channel.id, this.instanceId)) &&
        (await this.begin(channel, leaseAt))
      ) {
        acquired += 1
      }
    }
  }

  /**
   * Un bail à notre nom sans écoute : instance redémarrée avec le même nom, ou écoute coupée par la
   * garde. On reprend l'écoute plutôt que de laisser la chaîne sans personne 10 s, mais seulement
   * après avoir prolongé le bail : son TTL restant peut être court, voire écoulé.
   */
  private async adoptOwned(
    live: LiveChannel[],
    owners: Map<string, string | undefined>,
  ): Promise<void> {
    for (const channel of live) {
      if (owners.get(channel.id) !== this.instanceId || this.held.has(channel.id)) {
        continue
      }

      const leaseAt = this.clock()

      if (await this.store.renew(channel.id, this.instanceId)) {
        await this.begin(channel, leaseAt)
      }
    }
  }

  /**
   * Commence l'écoute. `leaseAt` est l'instant où le bail a été pris ou prolongé, relevé avant la
   * requête : le TTL de Redis court depuis ce moment, pas depuis la réponse. Si l'écoute ne démarre
   * pas, le bail est rendu pour qu'une autre instance essaie. Vrai si l'écoute a démarré.
   */
  private async begin(channel: LiveChannel, leaseAt: number): Promise<boolean> {
    try {
      this.listener.start(channel)
    } catch (error) {
      this.logger.error(
        `Écoute de ${channel.login} impossible : ${(error as Error).message}`,
        (error as Error).stack,
      )

      try {
        await this.store.release(channel.id, this.instanceId)
      } catch {
        // Le bail expirera seul en 10 s.
      }

      return false
    }

    this.held.set(channel.id, { login: channel.login, renewedAt: leaseAt })
    this.logger.log(`Écoute de ${channel.login} (${channel.id})`)

    return true
  }

  private async coordinate(): Promise<void> {
    // Une écoute en échec (Twitch injoignable, publication impossible) : mieux vaut rendre les
    // chaînes et sortir de la liste des instances que les garder sans rien lire. Les autres
    // instances ne comptent plus celle-ci dans le partage, et la reprennent à son retour.
    if (this.listener.failure()) {
      await this.leavePool()

      return
    }

    await this.store.heartbeat(this.instanceId)

    // Les baux d'abord : un tour lent ne doit pas les laisser expirer.
    await this.renewHeld()

    const [alive, live] = await Promise.all([this.store.aliveInstances(), this.source.list()])
    const instances = [...new Set([...alive, this.instanceId])].toSorted((a, b) =>
      a.localeCompare(b),
    )
    const liveIds = new Set(live.map((channel) => channel.id))
    const owners = await this.store.owners(live.map((channel) => channel.id))

    // Une chaîne qui n'est plus en live n'est plus écoutée.
    for (const channelId of this.held.keys()) {
      if (!liveIds.has(channelId)) {
        await this.drop(channelId, true)
      }
    }

    await this.adoptOwned(live, owners)

    const plan = planTick({ instances, live, owners, self: this.instanceId })

    for (const channelId of plan.release) {
      this.logger.log(`Chaîne ${channelId} rendue pour équilibrer les instances`)
      owners.set(channelId, undefined)
      await this.drop(channelId, true)
    }

    await this.acquireFree(plan.candidates, plan.quota)
  }

  /** Arrête l'écoute d'une chaîne, et rend son bail si `release`. */
  private async drop(channelId: string, release: boolean): Promise<void> {
    const channel = this.held.get(channelId)

    this.held.delete(channelId)
    await this.listener.stop(channelId)

    if (release) {
      try {
        await this.store.release(channelId, this.instanceId)
      } catch (error) {
        // Le bail expirera seul en 10 s.
        this.logger.warn(`Bail de ${channelId} non rendu : ${(error as Error).message}`)
      }
    }

    this.logger.log(`Fin de l'écoute de ${channel?.login ?? channelId}`)
  }

  /** Arrête les écoutes dont le bail n'a pas pu être prolongé à temps. */
  private async fence(): Promise<void> {
    const now = this.clock()

    for (const [channelId, { renewedAt }] of this.held.entries()) {
      // Une autre garde ou un tour a pu retirer la chaîne pendant un await.
      if (this.held.has(channelId) && now - renewedAt > this.fenceMs) {
        this.logger.error(
          `Bail de ${channelId} non renouvelé depuis ${now - renewedAt} ms : arrêt de l'écoute`,
        )
        await this.drop(channelId, false)
      }
    }
  }

  /** Rend toutes les chaînes et sort de la liste des instances (voir `coordinate`). */
  private async leavePool(): Promise<void> {
    for (const channelId of this.held.keys()) {
      this.logger.warn(`Écoute en échec : chaîne ${channelId} rendue`)
      await this.drop(channelId, true)
    }

    await this.store.leave(this.instanceId)
  }

  private async renewHeld(): Promise<void> {
    for (const [channelId, state] of this.held.entries()) {
      const leaseAt = this.clock()

      if (await this.store.renew(channelId, this.instanceId)) {
        state.renewedAt = leaseAt
      } else {
        this.logger.warn(`Bail de ${channelId} perdu : arrêt de l'écoute`)
        await this.drop(channelId, false)
      }
    }
  }

  private async run(): Promise<void> {
    while (!this.abort.signal.aborted) {
      try {
        await sleep(this.intervalMs, undefined, { signal: this.abort.signal })
      } catch {
        return
      }

      await this.tick()
    }
  }
}
