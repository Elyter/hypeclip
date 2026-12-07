import { type DefaultOptions, QueryClient } from '@tanstack/react-query'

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
        retry: 1,
        staleTime: 30_000,
        ...queryDefaults,
      },
    },
  })
}
