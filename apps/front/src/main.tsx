import './index.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'

import { App } from './App'
import { createQueryClient } from './lib/query-client'
import { routes } from './routes'

const root = document.querySelector('#root')

if (!root) {
  throw new Error('Element #root introuvable')
}

// Fausse gateway pour développer sans le back. Vite remplace la variable au build : en production,
// la branche et le module importé disparaissent du bundle.
if (import.meta.env.VITE_FAKE_API === 'true') {
  const { createFakeFetch, makeFakeClips } = await import('./api/fake-api')

  globalThis.fetch = createFakeFetch(makeFakeClips(65), { delayMs: 400 })
}

createRoot(root).render(
  <StrictMode>
    <App queryClient={createQueryClient()} router={createBrowserRouter(routes)} />
  </StrictMode>,
)
