import { channelLoginSchema, twitchUserIdSchema } from '@hypeclip/contracts'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { z } from 'zod'

import { USER_SERVICE_CONFIG, type UserServiceConfig } from '../config'

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token'
const USERS_URL = 'https://api.twitch.tv/helix/users'
const REVOKE_URL = 'https://id.twitch.tv/oauth2/revoke'

/**
 * Délai d'un appel à Twitch. La connexion en fait deux à la suite (échange du code, profil) et doit
 * tenir dans les 10 s que la gateway laisse à `auth.login`.
 */
export const TWITCH_REQUEST_TIMEOUT_MS = 4000

/** Jeton d'injection du `fetch` utilisé pour parler à Twitch (remplacé dans les tests). */
export const TWITCH_FETCH = Symbol('TWITCH_FETCH')

/** Le compte Twitch qui vient de se connecter. */
export interface TwitchIdentity {
  displayName: string
  id: string
  login: string
}

const tokenResponseSchema = z.object({ access_token: z.string().min(1) })

/** Corps d'un refus de Twitch : `{ status, message }`. */
const refusalSchema = z.object({ message: z.string() })

/** Longueur maximale du message de Twitch repris dans le journal. */
const REFUSAL_MESSAGE_MAX_LENGTH = 200

const usersResponseSchema = z.object({
  data: z
    .array(
      z.object({
        display_name: z.string().min(1).max(100),
        id: twitchUserIdSchema,
        login: channelLoginSchema,
      }),
    )
    .min(1),
})

/**
 * Connexion des utilisateurs avec Twitch (flux « authorization code »). Le secret de l'app ne
 * quitte pas user-service : la gateway ne fait que relayer le code reçu au callback.
 */
@Injectable()
export class TwitchOAuthClient {
  private readonly logger = new Logger(TwitchOAuthClient.name)

  constructor(
    @Inject(USER_SERVICE_CONFIG) private readonly config: UserServiceConfig,
    @Inject(TWITCH_FETCH) private readonly fetch: typeof globalThis.fetch,
  ) {}

  /** Échange le code contre un access token Twitch. `null` si Twitch refuse le code (expiré, déjà utilisé). */
  async exchangeCode(code: string): Promise<null | string> {
    const { clientId, clientSecret, redirectUri } = this.config.twitch
    const response = await this.request(TOKEN_URL, {
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
      method: 'POST',
    })

    if (response.status === 400) {
      const reason = await this.refusalMessage(response, [code, clientSecret])
      this.logger.warn(`Twitch a refusé le code de connexion (400) : ${reason}`)

      return null
    }

    const body = await this.parse(response, tokenResponseSchema, 'échange du code')

    return body.access_token
  }

  /** Le compte Twitch auquel appartient `accessToken`. Aucun scope n'est nécessaire. */
  async getUser(accessToken: string): Promise<TwitchIdentity> {
    const response = await this.request(USERS_URL, {
      headers: { Authorization: `Bearer ${accessToken}`, 'Client-Id': this.config.twitch.clientId },
      method: 'GET',
    })
    const { data } = await this.parse(response, usersResponseSchema, 'lecture du profil')
    // `.min(1)` garantit la présence du premier élément.
    const [user] = data as [(typeof data)[number]]

    return { displayName: user.display_name, id: user.id, login: user.login }
  }

  /** Révoque le token Twitch, dont Hypeclip n'a plus besoin. Ne lève jamais : l'échec est journalisé. */
  async revoke(accessToken: string): Promise<void> {
    try {
      const response = await this.request(REVOKE_URL, {
        body: new URLSearchParams({ client_id: this.config.twitch.clientId, token: accessToken }),
        method: 'POST',
      })

      if (!response.ok) {
        this.logger.warn(`Révocation du token Twitch refusée (${String(response.status)})`)
      }
    } catch (error) {
      this.logger.warn(`Révocation du token Twitch impossible : ${(error as Error).message}`)
    }
  }

  /** Valide une réponse 2xx ; un autre statut ou un corps hors format devient une TwitchOAuthError. */
  private async parse<T>(response: Response, schema: z.ZodType<T>, step: string): Promise<T> {
    if (!response.ok) {
      throw new TwitchOAuthError(response.status, `Twitch a refusé : ${step}`)
    }

    const result = schema.safeParse(await response.json().catch(() => {}))

    if (!result.success) {
      throw new TwitchOAuthError(502, `Réponse de Twitch invalide : ${step}`)
    }

    return result.data
  }

  /**
   * Le champ `message` d'une réponse de refus, sur une ligne et tronqué, pour le journal. Les
   * valeurs de `secrets` (code, secret de l'app) en sont masquées : Twitch pourrait les renvoyer.
   */
  private async refusalMessage(response: Response, secrets: string[]): Promise<string> {
    const body = refusalSchema.safeParse(await response.json().catch(() => {}))

    if (!body.success) {
      return 'sans message'
    }

    let message = body.data.message

    for (const secret of secrets.filter(Boolean)) {
      message = message.replaceAll(secret, '[masqué]')
    }

    return message.replaceAll(/\s+/g, ' ').trim().slice(0, REFUSAL_MESSAGE_MAX_LENGTH)
  }

  /** fetch avec timeout, dont les erreurs de transport deviennent des TwitchOAuthError. */
  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetch(url, {
        ...init,
        signal: AbortSignal.timeout(TWITCH_REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new TwitchOAuthError(504, 'Twitch n’a pas répondu à temps')
      }

      throw new TwitchOAuthError(503, 'Twitch injoignable')
    }
  }
}

/**
 * Échec d'un appel à Twitch : `status` est le statut renvoyé par Twitch, ou 502 (réponse
 * illisible), 503 (Twitch injoignable), 504 (pas de réponse à temps). Le message ne reprend jamais
 * la réponse de Twitch, qui pourrait contenir le code ou le token.
 */
export class TwitchOAuthError extends Error {
  override name = 'TwitchOAuthError'

  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
