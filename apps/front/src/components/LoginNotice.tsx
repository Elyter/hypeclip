import { useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'

type Outcome = 'cancelled' | 'error'

const MESSAGES: Record<Outcome, string> = {
  cancelled: 'Connexion annulée.',
  error: 'La connexion avec Twitch a échoué. Réessayez.',
}

interface Notice {
  outcome: Outcome
  /** La page de retour : le message disparaît dès qu'on en change. */
  pathname: string
}

/**
 * Au retour de Twitch, la gateway ajoute `?login=error` ou `?login=cancelled` à l'URL du front. Le
 * message est lu au premier rendu, puis le paramètre est retiré de l'URL. Il reste affiché jusqu'à
 * ce qu'on le ferme ou qu'on change de page.
 */
export function LoginNotice() {
  const [params, setParams] = useSearchParams()
  const { pathname } = useLocation()
  const [notice, setNotice] = useState<Notice | undefined>(() => {
    const outcome = params.get('login')

    return outcome === 'cancelled' || outcome === 'error' ? { outcome, pathname } : undefined
  })
  const hasOutcome = params.has('login')

  useEffect(() => {
    if (hasOutcome) {
      setParams(
        (current) => {
          current.delete('login')

          return current
        },
        { replace: true },
      )
    }
  }, [hasOutcome, setParams])

  // Changement de page : le message est oublié, pour ne pas revenir avec la page de retour.
  if (notice && notice.pathname !== pathname) {
    setNotice(undefined)
  }

  if (!notice || notice.pathname !== pathname) {
    return null
  }

  return (
    // Un refus sur Twitch n'est pas une erreur : annoncé poliment, sans interrompre.
    <div className="notice" role={notice.outcome === 'error' ? 'alert' : 'status'}>
      <p>{MESSAGES[notice.outcome]}</p>
      <button
        aria-label="Fermer le message"
        className="notice-close"
        onClick={() => setNotice(undefined)}
        type="button"
      >
        ×
      </button>
    </div>
  )
}
