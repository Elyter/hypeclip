/**
 * L'access token de la session, en mémoire seulement : jamais dans localStorage ni dans un cookie
 * lisible. Un rechargement de page le perd ; AuthProvider en redemande un avec le cookie de session.
 */
let accessToken: string | undefined
let unauthorizedHandler: (() => Promise<boolean>) | undefined

export function getAccessToken(): string | undefined {
  return accessToken
}

/** Appelé par le client API sur un 401 : renouvelle la session, `true` si elle l'a été. */
export function onUnauthorized(): Promise<boolean> {
  return unauthorizedHandler ? unauthorizedHandler() : Promise.resolve(false)
}

export function setAccessToken(token: string | undefined): void {
  accessToken = token
}

export function setUnauthorizedHandler(handler: (() => Promise<boolean>) | undefined): void {
  unauthorizedHandler = handler
}
