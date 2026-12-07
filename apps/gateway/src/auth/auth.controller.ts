import { Public } from '@hypeclip/auth'
import {
  type AuthAccess,
  authAccessSchema,
  authCodeSchema,
  type AuthSession,
  refreshTokenSchema,
  requestSubjects,
} from '@hypeclip/contracts'
import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Logger,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common'
import {
  ApiCookieAuth,
  ApiExcludeEndpoint,
  ApiForbiddenResponse,
  ApiFoundResponse,
  ApiGatewayTimeoutResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { type Request, type Response } from 'express'
import { randomBytes, timingSafeEqual } from 'node:crypto'

import { NatsRequester } from '../nats/nats-requester'
import { AUTH_HTTP_CONFIG, type AuthHttpConfig } from './auth-http.config'
import {
  cookieOptions,
  readCookie,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  STATE_COOKIE,
  STATE_COOKIE_MAX_AGE_MS,
  STATE_COOKIE_PATH,
} from './cookies'

const TWITCH_AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize'

/** `auth.login` attend deux appels à Twitch (4 s chacun au plus côté user-service). */
export const LOGIN_TIMEOUT_MS = 10_000

/**
 * Débit du callback, par adresse IP : chaque callback avec un `state` valide coûte deux appels à
 * Twitch, et n'importe qui obtient un `state` valide avec `GET /auth/twitch`.
 */
export const CALLBACK_RATE_LIMIT = { limit: 10, ttl: 60_000 }

type LoginOutcome = 'cancelled' | 'error'

const FORBIDDEN_ORIGIN = 'Origine non autorisée (GATEWAY_CORS_ORIGINS)'

/**
 * Connexion avec Twitch (US1). La gateway mène l'aller-retour OAuth et pose les cookies ; elle relaie
 * le code à user-service, qui l'échange et gère les sessions (docs/auth.md).
 */
@ApiTags('auth')
@Controller('auth')
@Public()
export class AuthController {
  private readonly logger = new Logger(AuthController.name)
  private readonly secure: boolean

  constructor(
    @Inject(AUTH_HTTP_CONFIG) private readonly config: AuthHttpConfig,
    private readonly nats: NatsRequester,
  ) {
    this.secure = new URL(config.twitch.redirectUri).protocol === 'https:'
  }

  /** Retour de Twitch : vérifie le `state`, échange le code par user-service, pose le cookie. */
  @ApiExcludeEndpoint()
  @Get('twitch/callback')
  @Throttle({ default: CALLBACK_RATE_LIMIT })
  async callback(
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const expected = readCookie(request.headers.cookie, STATE_COOKIE)
    response.clearCookie(STATE_COOKIE, cookieOptions(STATE_COOKIE_PATH, this.secure))

    // Les logs ne contiennent jamais la valeur du code ni du state.
    if (!sameState(query.state, expected)) {
      this.logger.warn(
        expected
          ? 'Callback Twitch refusé : state différent du cookie'
          : 'Callback Twitch refusé : pas de cookie de state (expiré, ou navigateur différent)',
      )

      return this.backToFront(response, 'error')
    }

    if (query.error !== undefined) {
      return this.backToFront(response, 'cancelled')
    }

    const code = authCodeSchema.safeParse(query.code)

    if (!code.success) {
      this.logger.warn('Callback Twitch refusé : code absent ou hors format')

      return this.backToFront(response, 'error')
    }

    let session: AuthSession | null

    try {
      ;({ session } = await this.nats.request(
        requestSubjects.authLogin,
        { code: code.data },
        { timeoutMs: LOGIN_TIMEOUT_MS },
      ))
    } catch (error) {
      this.logger.warn(`Connexion impossible : ${(error as Error).message}`)

      return this.backToFront(response, 'error')
    }

    if (!session) {
      // Souvent une redirect_uri absente de la console Twitch, ou différente de celle de user-service.
      this.logger.warn('Connexion refusée : user-service n’a pas pu échanger le code avec Twitch')

      return this.backToFront(response, 'error')
    }

    // Ce navigateur avait déjà une session (autre onglet, second clic) : personne ne la tiendra plus.
    this.revokeReplacedSession(request)
    this.setRefreshCookie(response, session)
    this.backToFront(response)
  }

  @ApiFoundResponse({ description: 'Redirection vers la page d’autorisation de Twitch' })
  @ApiOperation({
    description:
      'Ouvrir dans le navigateur (navigation pleine page), pas en fetch. Après l’autorisation, ' +
      'Twitch revient sur /auth/twitch/callback, qui renvoie au front avec le cookie de session ; ' +
      'en cas d’échec, avec `?login=error` ou `?login=cancelled`.',
    summary: 'Se connecter avec Twitch',
  })
  @Get('twitch')
  login(@Res() response: Response): void {
    const state = randomBytes(32).toString('base64url')
    const url = new URL(TWITCH_AUTHORIZE_URL)

    url.search = new URLSearchParams({
      client_id: this.config.twitch.clientId,
      redirect_uri: this.config.twitch.redirectUri,
      response_type: 'code',
      scope: '',
      state,
    }).toString()

    response.cookie(STATE_COOKIE, state, {
      ...cookieOptions(STATE_COOKIE_PATH, this.secure),
      maxAge: STATE_COOKIE_MAX_AGE_MS,
    })
    response.redirect(302, url.toString())
  }

  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiForbiddenResponse({ description: FORBIDDEN_ORIGIN })
  @ApiGatewayTimeoutResponse({ description: "user-service n'a pas répondu à temps" })
  @ApiNoContentResponse({ description: 'Session révoquée (ou absente) et cookie effacé' })
  @ApiOperation({
    description: 'Révoque le refresh token du cookie et toute sa famille, puis efface le cookie.',
    summary: 'Se déconnecter',
  })
  @ApiServiceUnavailableResponse({ description: 'user-service ou NATS indisponible' })
  @ApiTooManyRequestsResponse({ description: 'Trop de requêtes depuis cette adresse' })
  @HttpCode(204)
  @Post('logout')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    this.checkOrigin(request)
    const token = refreshTokenSchema.safeParse(readCookie(request.headers.cookie, REFRESH_COOKIE))
    // Effacé d'abord : même si la révocation échoue, ce navigateur n'a plus de session.
    this.clearRefreshCookie(response)

    if (token.success) {
      await this.nats.request(requestSubjects.authLogout, { refreshToken: token.data })
    }
  }

  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiForbiddenResponse({ description: FORBIDDEN_ORIGIN })
  @ApiGatewayTimeoutResponse({ description: "user-service n'a pas répondu à temps" })
  @ApiOkResponse({ standardSchema: authAccessSchema })
  @ApiOperation({
    description:
      'Échange le refresh token du cookie `hc_refresh` (à envoyer avec `credentials: "include"`) ' +
      'contre un access token de 15 min, et pose le refresh token suivant dans le cookie.',
    summary: 'Renouveler la session',
  })
  @ApiServiceUnavailableResponse({ description: 'user-service ou NATS indisponible' })
  @ApiTooManyRequestsResponse({ description: 'Trop de requêtes depuis cette adresse' })
  @ApiUnauthorizedResponse({ description: 'Pas de session, ou session expirée ou révoquée' })
  @HttpCode(200)
  @Post('refresh')
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthAccess> {
    this.checkOrigin(request)
    const token = refreshTokenSchema.safeParse(readCookie(request.headers.cookie, REFRESH_COOKIE))

    if (!token.success) {
      this.clearRefreshCookie(response)
      throw new UnauthorizedException('Pas de session')
    }

    const { session } = await this.nats.request(requestSubjects.authRefresh, {
      refreshToken: token.data,
    })

    if (!session) {
      this.clearRefreshCookie(response)
      throw new UnauthorizedException('Session expirée ou révoquée')
    }

    this.setRefreshCookie(response, session)

    return authAccessSchema.parse(session)
  }

  private backToFront(response: Response, outcome?: LoginOutcome): void {
    if (!outcome) {
      return response.redirect(302, this.config.frontUrl)
    }

    const url = new URL(this.config.frontUrl)
    url.searchParams.set('login', outcome)
    response.redirect(302, url.toString())
  }

  /**
   * Refuse un `POST /auth/*` venu d'une origine hors de GATEWAY_CORS_ORIGINS. `SameSite=Lax` arrête
   * les autres sites, pas une autre origine du même site (un autre port de localhost, un autre
   * sous-domaine) : un simple formulaire pourrait sinon déconnecter l'utilisateur.
   *
   * Passent aussi : une requête sans en-tête `Origin` (curl ; un navigateur l'envoie toujours sur
   * un `POST` cross-origin), et une requête de la gateway elle-même (Swagger sur /docs).
   */
  private checkOrigin(request: Request): void {
    const origin = request.headers.origin

    if (
      origin === undefined ||
      this.config.corsOrigins.includes(origin) ||
      URL.parse(origin)?.host === request.headers.host
    ) {
      return
    }

    throw new ForbiddenException(FORBIDDEN_ORIGIN)
  }

  private clearRefreshCookie(response: Response): void {
    response.clearCookie(REFRESH_COOKIE, cookieOptions(REFRESH_COOKIE_PATH, this.secure))
  }

  /** Révoque au mieux la session du cookie `hc_refresh` reçu, sans retarder la redirection. */
  private revokeReplacedSession(request: Request): void {
    const token = refreshTokenSchema.safeParse(readCookie(request.headers.cookie, REFRESH_COOKIE))

    if (!token.success) {
      return
    }

    this.nats.request(requestSubjects.authLogout, { refreshToken: token.data }).catch((error) => {
      this.logger.warn(`Ancienne session non révoquée : ${(error as Error).message}`)
    })
  }

  private setRefreshCookie(response: Response, session: AuthSession): void {
    response.cookie(REFRESH_COOKIE, session.refreshToken, {
      ...cookieOptions(REFRESH_COOKIE_PATH, this.secure),
      maxAge: Math.max(0, Date.parse(session.refreshTokenExpiresAt) - Date.now()),
    })
  }
}

/** Compare le `state` reçu de Twitch à celui du cookie, en temps constant. */
function sameState(received: unknown, expected: string | undefined): boolean {
  if (typeof received !== 'string' || !expected) {
    return false
  }

  const a = Buffer.from(received)
  const b = Buffer.from(expected)

  return a.length === b.length && timingSafeEqual(a, b)
}
