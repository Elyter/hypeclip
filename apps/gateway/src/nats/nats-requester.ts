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
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common'
import { ClientProxy } from '@nestjs/microservices'
import { EmptyResponseException } from '@nestjs/microservices/errors/empty-response.exception'
import { firstValueFrom, timeout, TimeoutError } from 'rxjs'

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
 * Envoie une requête NATS à un service et renvoie sa réponse, validées toutes deux par les
 * contrats de @hypeclip/contracts. Les échecs deviennent des erreurs HTTP :
 *
 * - 400 : le service refuse la requête (`INVALID_REQUEST`, par exemple un curseur illisible) ;
 * - 502 : le service a échoué, ou sa réponse ne respecte pas le contrat ;
 * - 503 : aucun service abonné au sujet (service arrêté), ou NATS injoignable ;
 * - 504 : le service n'a pas répondu dans le délai (bloqué ou surchargé).
 */
@Injectable()
export class NatsRequester {
  private readonly logger = new Logger(NatsRequester.name)

  constructor(@Inject(NATS_CLIENT) private readonly client: ClientProxy) {}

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
    const request = parseRequest(subject, payload)
    let response: unknown

    try {
      response = await firstValueFrom(
        this.client.send<unknown>(subject, request).pipe(timeout(timeoutMs)),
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

    // Une autre erreur levée côté gateway : connexion à NATS impossible ou perdue.
    if (error instanceof Error) {
      this.logger.error(`NATS injoignable pour ${subject}`, error)

      return new ServiceUnavailableException('Service indisponible')
    }

    // Une erreur renvoyée par le service : un objet sérialisé, pas une instance d'Error.
    if (isInvalidRequest(error)) {
      // Même forme que les autres erreurs HTTP de Nest, avec le détail des champs refusés.
      return new BadRequestException({
        error: 'Bad Request',
        issues: error.issues,
        message: 'Requête refusée',
        statusCode: 400,
      })
    }

    this.logger.error(`Erreur du service sur ${subject}`, JSON.stringify(error))

    return new BadGatewayException('Erreur du service')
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
