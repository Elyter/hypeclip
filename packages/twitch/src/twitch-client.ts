const HELIX_URL = 'https://api.twitch.tv/helix'
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token'
const REQUEST_TIMEOUT_MS = 10_000

const BROADCASTER_ID = /^\d{1,20}$/
const CLIP_ID = /^[\w-]{1,100}$/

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
  /** Refresh token du compte bot, avec le scope clips:edit. */
  refreshToken: string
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

interface HelixResponse<T> {
  data: T[]
}

interface TokenResponse {
  access_token: string
  refresh_token: string
}

/** Réponse en erreur de Twitch. `status` permet à l'appelant de distinguer un refus (403) d'une panne. */
export class TwitchApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'TwitchApiError'
  }
}

export class TwitchClient {
  private accessToken: string | undefined
  private readonly fetch: typeof fetch
  private refreshing: Promise<string> | undefined
  private refreshToken: string

  constructor(private readonly options: TwitchClientOptions) {
    if (!options.clientId || !options.clientSecret || !options.refreshToken) {
      throw new TypeError('Identifiants Twitch manquants')
    }

    this.refreshToken = options.refreshToken
    this.fetch = options.fetch ?? globalThis.fetch
  }

  /** Lance la création d'un clip. Twitch le traite en asynchrone : le confirmer ensuite avec getClip. */
  async createClip(broadcasterId: string): Promise<CreatedClip> {
    if (!BROADCASTER_ID.test(broadcasterId)) {
      throw new TypeError('broadcasterId invalide')
    }

    const body = await this.helix<HelixResponse<{ edit_url: string; id: string }>>(
      'POST',
      '/clips',
      {
        broadcaster_id: broadcasterId,
      },
    )
    const clip = body.data[0]

    if (!clip) {
      throw new TwitchApiError(502, 'Twitch n’a renvoyé aucun clip')
    }

    return { editUrl: clip.edit_url, id: clip.id }
  }

  /** Renvoie null tant que Twitch n'a pas fini de créer le clip. */
  async getClip(clipId: string): Promise<Clip | null> {
    if (!CLIP_ID.test(clipId)) {
      throw new TypeError('clipId invalide')
    }

    const body = await this.helix<HelixResponse<HelixClip>>('GET', '/clips', { id: clipId })
    const clip = body.data[0]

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

  private async helix<T>(method: string, path: string, params: Record<string, string>): Promise<T> {
    const token = await this.getAccessToken()
    let response = await this.send(method, path, params, token)

    // Token expiré ou révoqué : on le renouvelle et on réessaie une seule fois.
    if (response.status === 401) {
      if (this.accessToken === token) {
        this.accessToken = undefined
      }

      response = await this.send(method, path, params, await this.getAccessToken())
    }

    if (!response.ok) {
      throw new TwitchApiError(response.status, await readErrorMessage(response))
    }

    return (await response.json()) as T
  }

  private async refresh(): Promise<string> {
    const response = await this.fetch(TOKEN_URL, {
      body: new URLSearchParams({
        client_id: this.options.clientId,
        client_secret: this.options.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken,
      }),
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (!response.ok) {
      throw new TwitchApiError(response.status, 'Renouvellement du token Twitch refusé')
    }

    const token = (await response.json()) as TokenResponse
    this.accessToken = token.access_token
    // Twitch peut changer le refresh token à chaque renouvellement : on garde le dernier.
    this.refreshToken = token.refresh_token

    return token.access_token
  }

  private send(
    method: string,
    path: string,
    params: Record<string, string>,
    token: string,
  ): Promise<Response> {
    const url = new URL(HELIX_URL + path)
    url.search = new URLSearchParams(params).toString()

    return this.fetch(url, {
      headers: { Authorization: `Bearer ${token}`, 'Client-Id': this.options.clientId },
      method,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  }
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown }

    if (typeof body.message === 'string') {
      return body.message
    }
  } catch {
    // Corps absent ou non JSON : on retombe sur le statut HTTP.
  }

  return `Twitch a répondu ${response.status}`
}
