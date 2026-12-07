const HELIX_URL = 'https://api.twitch.tv/helix'
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token'
const REQUEST_TIMEOUT_MS = 10_000

const BROADCASTER_ID = /^\d{1,20}$/
const CLIP_ID = /^[\w-]{1,100}$/
const LOGIN = /^[a-z0-9_]{1,25}$/

export interface Clip {
  broadcasterId: string
  createdAt: string
  duration: number
  id: string
  thumbnailUrl: string
  title: string
  url: string
}

export interface CreatedClip {
  editUrl: string
  id: string
}

export interface TwitchClientOptions {
  clientId: string
  clientSecret: string
  /** Pour les tests : remplace le fetch global. */
  fetch?: typeof fetch
  /**
   * Appelé quand Twitch fait tourner le refresh token, pour que l'app le stocke et le repasse
   * en `refreshToken` au prochain démarrage. Doit gérer ses propres erreurs.
   */
  onRefreshToken?: (refreshToken: string) => void
  /** Refresh token du compte bot, avec le scope clips:edit. */
  refreshToken: string
}

export interface TwitchUser {
  displayName: string
  id: string
  login: string
}

interface HelixClip {
  broadcaster_id: string
  created_at: string
  duration: number
  id: string
  thumbnail_url: string
  title: string
  url: string
}

/**
 * Échec d'un appel à Twitch. `status` est le statut HTTP renvoyé par Twitch, ou 502 (réponse
 * illisible), 503 (Twitch injoignable), 504 (pas de réponse à temps).
 */
export class TwitchApiError extends Error {
  /** Délai conseillé par Twitch avant de réessayer, sur un 429 ou un 5xx. */
  readonly retryAfterMs: number | undefined

  constructor(
    readonly status: number,
    message: string,
    options: { cause?: unknown; retryAfterMs?: number } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = 'TwitchApiError'
    this.retryAfterMs = options.retryAfterMs
  }
}

/** Le renouvellement du token a échoué : à distinguer d'un 401 de l'API Helix. */
export class TwitchAuthError extends TwitchApiError {
  constructor(status: number, message: string) {
    super(status, message)
    this.name = 'TwitchAuthError'
  }
}

export class TwitchClient {
  private accessToken: string | undefined
  private readonly fetch: typeof fetch
  private refreshing: Promise<string> | undefined
  private refreshToken: string

  constructor(private readonly options: TwitchClientOptions) {
    if (!options.clientId || !options.clientSecret || !options.refreshToken) {
      throw new TwitchInputError('Identifiants Twitch manquants')
    }

    this.refreshToken = options.refreshToken
    this.fetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  }

  /** Lance la création d'un clip. Twitch le traite en asynchrone : le confirmer ensuite avec getClip. */
  async createClip(broadcasterId: string): Promise<CreatedClip> {
    if (!BROADCASTER_ID.test(broadcasterId)) {
      throw new TwitchInputError('broadcasterId invalide')
    }

    const [clip] = await this.helix<{ edit_url: string; id: string }>('POST', '/clips', {
      broadcaster_id: broadcasterId,
    })

    if (typeof clip?.id !== 'string') {
      throw new TwitchApiError(502, 'Twitch n’a renvoyé aucun clip')
    }

    return { editUrl: clip.edit_url, id: clip.id }
  }

  /** Renvoie null tant que Twitch n'a pas fini de créer le clip. */
  async getClip(clipId: string): Promise<Clip | null> {
    if (!CLIP_ID.test(clipId)) {
      throw new TwitchInputError('clipId invalide')
    }

    const [clip] = await this.helix<HelixClip>('GET', '/clips', { id: clipId })

    if (!clip) {
      return null
    }

    return {
      broadcasterId: clip.broadcaster_id,
      createdAt: clip.created_at,
      duration: clip.duration,
      id: clip.id,
      thumbnailUrl: clip.thumbnail_url,
      title: clip.title,
      url: clip.url,
    }
  }

  /** Compte Twitch d'un login (en minuscules), ou null si aucun compte ne le porte. */
  async getUserByLogin(login: string): Promise<null | TwitchUser> {
    if (!LOGIN.test(login)) {
      throw new TwitchInputError('login invalide')
    }

    const [user] = await this.helix<unknown>('GET', '/users', { login })

    if (user === undefined) {
      return null
    }

    if (
      !isObject(user) ||
      typeof user.id !== 'string' ||
      !BROADCASTER_ID.test(user.id) ||
      typeof user.login !== 'string' ||
      !LOGIN.test(user.login) ||
      !isNonEmptyString(user.display_name)
    ) {
      throw new TwitchApiError(502, 'Compte Twitch invalide dans la réponse')
    }

    return { displayName: user.display_name, id: user.id, login: user.login }
  }

  private getAccessToken(): Promise<string> {
    if (this.accessToken) {
      return Promise.resolve(this.accessToken)
    }

    // Une seule requête de renouvellement à la fois, partagée par les appels concurrents.
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = undefined
    })

    return this.refreshing
  }

  /** Appelle Helix et renvoie le tableau `data` de la réponse. */
  private async helix<T>(
    method: string,
    path: string,
    params: Record<string, string>,
  ): Promise<T[]> {
    const hadToken = this.accessToken !== undefined
    const token = await this.getAccessToken()
    let response = await this.send(method, path, params, token)

    // Token expiré ou révoqué : on le renouvelle et on réessaie une fois. Si le token vient d'être
    // obtenu, le 401 a une autre cause (Client-Id, scope) et un nouveau refresh n'y changerait rien.
    if (response.status === 401 && hadToken) {
      if (this.accessToken === token) {
        this.accessToken = undefined
      }

      response = await this.send(method, path, params, await this.getAccessToken())
    }

    if (!response.ok) {
      throw new TwitchApiError(response.status, await readErrorMessage(response), {
        retryAfterMs: readRetryAfterMs(response),
      })
    }

    const body = await readJson(response)

    if (!isObject(body) || !Array.isArray(body.data)) {
      throw new TwitchApiError(502, 'Réponse Twitch sans tableau data')
    }

    return body.data as T[]
  }

  private async refresh(): Promise<string> {
    const response = await this.request(TOKEN_URL, {
      body: new URLSearchParams({
        client_id: this.options.clientId,
        client_secret: this.options.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken,
      }),
      method: 'POST',
    })

    if (!response.ok) {
      throw new TwitchAuthError(response.status, 'Renouvellement du token Twitch refusé')
    }

    const body = await readJson(response)

    if (
      !isObject(body) ||
      !isNonEmptyString(body.access_token) ||
      !isNonEmptyString(body.refresh_token)
    ) {
      throw new TwitchAuthError(502, 'Réponse de renouvellement du token Twitch invalide')
    }

    this.accessToken = body.access_token

    if (body.refresh_token !== this.refreshToken) {
      this.refreshToken = body.refresh_token
      this.options.onRefreshToken?.(body.refresh_token)
    }

    return body.access_token
  }

  /** fetch avec timeout, dont les erreurs de transport deviennent des TwitchApiError. */
  private async request(url: string | URL, init: RequestInit): Promise<Response> {
    try {
      return await this.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new TwitchApiError(504, 'Twitch n’a pas répondu à temps', { cause: error })
      }

      throw new TwitchApiError(503, 'Twitch injoignable', { cause: error })
    }
  }

  private send(
    method: string,
    path: string,
    params: Record<string, string>,
    token: string,
  ): Promise<Response> {
    const url = new URL(HELIX_URL + path)
    url.search = new URLSearchParams(params).toString()

    return this.request(url, {
      headers: { Authorization: `Bearer ${token}`, 'Client-Id': this.options.clientId },
      method,
    })
  }
}

/** Paramètre refusé avant tout appel à Twitch. */
export class TwitchInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TwitchInputError'
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json()

    if (isObject(body) && typeof body.message === 'string') {
      return body.message
    }
  } catch {
    // Corps absent ou non JSON : on retombe sur le statut HTTP.
  }

  return `Twitch a répondu ${response.status}`
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch (error) {
    throw new TwitchApiError(502, 'Réponse Twitch illisible', { cause: error })
  }
}

/** Délai avant de réessayer : Retry-After (secondes), sinon Ratelimit-Reset (date Unix) de Helix. */
function readRetryAfterMs(response: Response): number | undefined {
  if (response.status !== 429 && response.status < 500) {
    return undefined
  }

  const retryAfter = Number(response.headers.get('Retry-After'))

  if (response.headers.has('Retry-After') && Number.isFinite(retryAfter)) {
    return Math.max(0, retryAfter * 1000)
  }

  const reset = Number(response.headers.get('Ratelimit-Reset'))

  if (response.headers.has('Ratelimit-Reset') && Number.isFinite(reset)) {
    return Math.max(0, reset * 1000 - Date.now())
  }

  return undefined
}
