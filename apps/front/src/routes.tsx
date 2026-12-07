import { type RouteObject } from 'react-router'

import { Layout } from './components/Layout'
import { AdminPage } from './pages/AdminPage'
import { ChannelPage } from './pages/ChannelPage'
import { ErrorPage } from './pages/ErrorPage'
import { FeedPage } from './pages/FeedPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { StreamerSettingsPage } from './pages/StreamerSettingsPage'

/** Les pages de l'app, affichées dans le layout. */
export const pageRoutes: RouteObject[] = [
  { element: <FeedPage />, index: true },
  { element: <ChannelPage />, path: 'channels/:login' },
  { element: <StreamerSettingsPage />, path: 'settings' },
  { element: <AdminPage />, path: 'admin' },
  { element: <NotFoundPage />, path: '*' },
]

/**
 * Table des routes autour des pages données (les tests y ajoutent les leurs).
 * `/settings` (streamer) et `/admin` (admin) seront protégées par rôle une fois la connexion en
 * place (US1) ; la gateway reste la vraie barrière.
 */
export function createRoutes(pages: RouteObject[] = pageRoutes): RouteObject[] {
  return [
    {
      children: [
        {
          // Route sans path qui englobe les pages : si l'une plante, ErrorPage s'affiche dans le
          // layout, et le header comme la navigation restent en place.
          children: pages,
          errorElement: <ErrorPage />,
        },
      ],
      element: <Layout />,
      // Dernier recours, si le layout lui-même plante.
      errorElement: <ErrorPage />,
      path: '/',
    },
  ]
}

export const routes = createRoutes()
