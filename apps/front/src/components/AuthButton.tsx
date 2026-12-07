import { useAuth } from '../auth/AuthProvider'

/** Connexion avec Twitch, ou nom de l'utilisateur et déconnexion. */
export function AuthButton() {
  const auth = useAuth()

  // Pendant le premier renouvellement, un emplacement vide de la même largeur : un utilisateur
  // connecté ne voit pas « Se connecter » s'afficher une fraction de seconde à chaque chargement.
  if (auth.status === 'loading') {
    return (
      <span aria-hidden="true" className="button auth-pending">
        Se connecter avec Twitch
      </span>
    )
  }

  if (auth.status === 'anonymous') {
    return (
      <a className="button" href={auth.loginUrl}>
        Se connecter avec Twitch
      </a>
    )
  }

  return (
    <div className="account">
      <span className="account-name">{auth.user.displayName}</span>
      <button className="button" onClick={() => void auth.logout()} type="button">
        Se déconnecter
      </button>
    </div>
  )
}
