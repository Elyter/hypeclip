// Variables d'environnement du front, lues au build par Vite. Modèle : apps/front/.env.example.
interface ImportMetaEnv {
  /** Base de la gateway, sans `/` final. Par défaut en développement : http://localhost:3000. */
  readonly VITE_API_URL?: string
  /** `true` : une fausse gateway en mémoire répond à la place de la vraie (développement). */
  readonly VITE_FAKE_API?: string
}
