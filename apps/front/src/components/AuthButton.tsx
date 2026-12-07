import { useAuth } from '../auth/AuthProvider'

/** Connexion avec Twitch, ou nom de l'utilisateur et déconnexion. */
export function AuthButton() {
  const auth = useAuth()

  if (auth.status === 'loading') {
    return (
      <button className="button" disabled type="button">
        Se connecter avec Twitch
      </button>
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
