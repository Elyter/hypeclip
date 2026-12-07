import { type RouteObject } from 'react-router'

import { Layout } from './components/Layout'
import { AdminPage } from './pages/AdminPage'
import { ChannelPage } from './pages/ChannelPage'
import { ErrorPage } from './pages/ErrorPage'
import { FeedPage } from './pages/FeedPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { StreamerSettingsPage } from './pages/StreamerSettingsPage'

/**
 * Routes du front. `/settings` (streamer) et `/admin` (admin) seront protégées par rôle
 * une fois la connexion en place (US1) ; la gateway reste la vraie barrière.
 */
export const routes: RouteObject[] = [
  {
    children: [
      { element: <FeedPage />, index: true },
      { element: <ChannelPage />, path: 'channels/:login' },
      { element: <StreamerSettingsPage />, path: 'settings' },
      { element: <AdminPage />, path: 'admin' },
      { element: <NotFoundPage />, path: '*' },
    ],
    element: <Layout />,
    errorElement: <ErrorPage />,
    path: '/',
  },
]
