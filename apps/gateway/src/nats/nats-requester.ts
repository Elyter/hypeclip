import {
  parseRequest,
  parseResponse,
  type RequestPayload,
  type RequestSubject,
  type ResponsePayload,
} from '@hypeclip/contracts'
import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common'
import { ClientProxy } from '@nestjs/microservices'
import { EmptyResponseException } from '@nestjs/microservices/errors/empty-response.exception'
import { firstValueFrom, map, race, Subject, type Subscription, timeout, TimeoutError } from 'rxjs'
import { z } from 'zod'

export const NATS_CLIENT = Symbol('NATS_CLIENT')

/**
 * Temps laissé à un service pour répondre. Sans abonné au sujet, NATS le signale tout de suite
 * (« no responders ») ; ce délai couvre un service abonné mais bloqué ou surchargé.
 */
export const REQUEST_TIMEOUT_MS = 3000

/** Erreur renvoyée par un service pour une requête hors contrat (voir docs/nats.md). */
interface InvalidRequestError {
  code: 'INVALID_REQUEST'
  issues?: unknown
}

/**
 * Ce que le front reçoit d'un champ refusé par le service : le message et le chemin, rien d'autre.
 * zod retire les autres clés d'une erreur (valeur reçue, détails internes).
 */
const publicIssueSchema = z.object({
  message: z.string(),
  // `user-service` joint le chemin par des points ; zod le donne en tableau.
  path: z.union([z.string(), z.array(z.union([z.string(), z.number()]))]).optional(),
})

export type PublicIssue = z.infer<typeof publicIssueSchema>

/** La connexion à NATS s'est perdue pendant qu'une requête attendait sa réponse. */
class ConnectionLostError extends Error {
  constructor() {
    super('Connexion à NATS perdue')
  }
}

/**
 * Envoie une requête NATS à un service et renvoie sa réponse, validées toutes deux par les
 * contrats de @hypeclip/contracts. Les échecs deviennent des erreurs HTTP :
 *
 * - 400 : le service refuse la requête (`INVALID_REQUEST`, par exemple un curseur illisible) ;
 * - 500 : la gateway construit une requête hors contrat (un bug de la gateway, pas du client) ;
 * - 502 : le service a échoué, ou sa réponse ne respecte pas le contrat ;
 * - 503 : aucun service abonné au sujet (service arrêté), NATS injoignable, ou connexion à NATS
 *   perdue ou en cours de rétablissement : réponse immédiate, sans attendre le délai ;
 * - 504 : le service n'a pas répondu dans le délai (bloqué ou surchargé).
 */
@Injectable()
export class NatsRequester implements OnModuleDestroy {
  /** Émet quand une connexion établie se perd : les requêtes en attente n'auront pas de réponse. */
  private readonly connectionLost = new Subject<void>()
  /** Dernier état connu de la connexion (`connected`, `disconnected`, `reconnecting`). */
  private connectionStatus: string | undefined
  private readonly logger = new Logger(NatsRequester.name)
  private readonly statusSubscription: Subscription

  constructor(@Inject(NATS_CLIENT) private readonly client: ClientProxy) {
    this.statusSubscription = client.status.subscribe((status) => {
      const wasConnected = this.connectionStatus === 'connected'

      this.connectionStatus = status

      if (wasConnected && status !== 'connected') {
        this.connectionLost.next()
      }
    })
  }

  onModuleDestroy(): void {
    this.statusSubscription.unsubscribe()
    this.connectionLost.complete()
  }

  /**
   * `options.timeoutMs` remplace REQUEST_TIMEOUT_MS pour une requête plus lente par nature, comme
   * `auth.login`, qui attend deux appels à Twitch.
   */
  async request<S extends RequestSubject>(
    subject: S,
    payload: RequestPayload<S>,
    options: { timeoutMs?: number } = {},
  ): Promise<ResponsePayload<S>> {
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
    const request = this.validateRequest(subject, payload)

    // Pendant une reconnexion, inutile d'envoyer : 503 tout de suite. `disconnected` ne bloque
    // pas l'envoi : après ses tentatives de reconnexion, le client NATS abandonne, et seul un
    // nouvel envoi ouvre une nouvelle connexion.
    if (this.connectionStatus === 'reconnecting') {
      this.logger.warn(`NATS en cours de reconnexion, ${subject} non envoyée`)

      throw new ServiceUnavailableException('Service indisponible')
    }

    let response: unknown

    try {
      response = await firstValueFrom(
        race(
          this.client.send<unknown>(subject, request),
          // Une requête en attente quand la connexion se perd n'aura pas de réponse : 503 sans
          // attendre le délai.
          this.connectionLost.pipe(
            map(() => {
              throw new ConnectionLostError()
            }),
          ),
        ).pipe(timeout(timeoutMs)),
      )
    } catch (error) {
      throw this.toHttpError(subject, error, timeoutMs)
    }

    try {
      return parseResponse(subject, response)
    } catch (error) {
      this.logger.error(`Réponse hors contrat sur ${subject}`, error)
      throw new BadGatewayException('Réponse invalide du service')
    }
  }

  private toHttpError(subject: RequestSubject, error: unknown, timeoutMs: number): Error {
    if (error instanceof TimeoutError) {
      this.logger.warn(`Pas de réponse sur ${subject} en ${String(timeoutMs)} ms`)

      return new GatewayTimeoutException("Le service n'a pas répondu à temps")
    }

    if (error instanceof EmptyResponseException) {
      this.logger.error(`Aucun service abonné à ${subject}`)

      return new ServiceUnavailableException('Service indisponible')
    }

    // Une autre erreur levée côté gateway : connexion à NATS impossible ou perdue. Pendant une
    // reconnexion, le client Nest rejette tout de suite avec une chaîne (« Connection lost.
    // Trying to reconnect... »), pas une instance d'Error. Un service renvoie toujours un objet.
    if (error instanceof Error || typeof error === 'string') {
      this.logger.error(`NATS injoignable pour ${subject}`, error)

      return new ServiceUnavailableException('Service indisponible')
    }

    // Une erreur renvoyée par le service : un objet sérialisé, pas une instance d'Error.
    if (isInvalidRequest(error)) {
      // Même forme que les autres erreurs HTTP de Nest, avec le détail des champs refusés.
      return new BadRequestException({
        error: 'Bad Request',
        issues: toPublicIssues(error.issues),
        message: 'Requête refusée',
        statusCode: 400,
      })
    }

    this.logger.error(`Erreur du service sur ${subject}`, JSON.stringify(error))

    return new BadGatewayException('Erreur du service')
  }

  /**
   * Valide la requête avant l'envoi. Les paramètres du client sont déjà validés par la route :
   * une requête hors contrat ici est un bug de la gateway, d'où un 500 et un log qui dit quoi.
   */
  private validateRequest<S extends RequestSubject>(
    subject: S,
    payload: RequestPayload<S>,
  ): RequestPayload<S> {
    try {
      return parseRequest(subject, payload)
    } catch (error) {
      const fields =
        error instanceof z.ZodError
          ? error.issues.map(({ message, path }) => `${path.join('.') || '(racine)'} : ${message}`)
          : [String(error)]

      this.logger.error(`Requête hors contrat sur ${subject}, non envoyée : ${fields.join(' ; ')}`)

      throw new InternalServerErrorException()
    }
  }
}

function isInvalidRequest(error: unknown): error is InvalidRequestError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'INVALID_REQUEST'
  )
}

/** Ne garde que `message` et `path` de chaque erreur ; ignore celles qui n'ont pas de message. */
function toPublicIssues(issues: unknown): PublicIssue[] {
  if (!Array.isArray(issues)) {
    return []
  }

  return issues.flatMap((issue) => {
    const result = publicIssueSchema.safeParse(issue)

    return result.success ? [result.data] : []
  })
}
