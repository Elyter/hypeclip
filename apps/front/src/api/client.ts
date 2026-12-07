/** Gateway utilisée en développement quand `VITE_API_URL` n'est pas définie. */
const DEV_API_URL = 'http://localhost:3000'

/** La gateway a répondu, mais avec un statut d'erreur. */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`La gateway a répondu ${String(status)}`)
    this.name = 'ApiError'
  }
}

/**
 * Base des appels HTTP, lue dans `VITE_API_URL` au build. En développement, la gateway locale
 * par défaut ; en production, une variable manquante est une erreur de configuration.
 */
export function apiBaseUrl(): string {
  const url = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? DEV_API_URL : undefined)

  if (!url) {
    throw new Error('VITE_API_URL manquante : voir apps/front/.env.example')
  }

  return url.endsWith('/') ? url.slice(0, -1) : url
}

/** GET `path` sur la gateway et renvoie le JSON, encore à valider. Les paramètres vides sont omis. */
export async function getJson(
  path: string,
  params: Record<string, string | undefined>,
  signal?: AbortSignal,
): Promise<unknown> {
  const query = new URLSearchParams()

  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) {
      query.set(name, value)
    }
  }

  const response = await fetch(`${apiBaseUrl()}${path}?${query.toString()}`, {
    headers: { Accept: 'application/json' },
    signal,
  })

  if (!response.ok) {
    throw new ApiError(response.status)
  }

  return response.json()
}
