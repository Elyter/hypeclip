import { type GatewayConfig } from '../config'

/** Jeton d'injection de la configuration des routes /auth. */
export const AUTH_HTTP_CONFIG = Symbol('AUTH_HTTP_CONFIG')

export type AuthHttpConfig = Pick<GatewayConfig, 'corsOrigins' | 'frontUrl' | 'twitch'>
