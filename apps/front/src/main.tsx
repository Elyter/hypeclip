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

createRoot(root).render(
  <StrictMode>
    <App queryClient={createQueryClient()} router={createBrowserRouter(routes)} />
  </StrictMode>,
)
