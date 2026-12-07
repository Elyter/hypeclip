import { type DefaultOptions, QueryClient } from '@tanstack/react-query'

import { ApiError } from '../api/client'

/**
 * Client TanStack Query partagé par toute l'app. Une fonction pour que chaque test ait son propre
 * cache ; `queryDefaults` permet aux tests de couper les relances (`retry: false`).
 */
export function createQueryClient(queryDefaults: DefaultOptions['queries'] = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Le temps réel (US9) pousse les nouveaux clips : inutile de recharger à chaque retour sur l'onglet.
        refetchOnWindowFocus: false,
        // Un nouvel essai, sauf si la gateway a refusé la requête (4xx) : la renvoyer n'y changerait rien.
        retry: (failureCount, error) =>
          failureCount < 1 && !(error instanceof ApiError && error.status < 500),
        staleTime: 30_000,
        ...queryDefaults,
      },
    },
  })
}
