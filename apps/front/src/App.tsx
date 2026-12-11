import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type DataRouter, RouterProvider } from 'react-router'

import { AuthProvider } from './auth/AuthProvider'

interface AppProps {
  readonly queryClient: QueryClient
  readonly router: DataRouter
}

/** Racine de l'app. Le router et le client sont injectés : navigateur dans `main.tsx`, mémoire dans les tests. */
export function App({ queryClient, router }: AppProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  )
}
