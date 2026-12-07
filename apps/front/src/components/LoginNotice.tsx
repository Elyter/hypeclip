import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

const MESSAGES: Partial<Record<string, string>> = {
  cancelled: 'Connexion annulée.',
  error: 'La connexion avec Twitch a échoué. Réessayez.',
}

/**
 * Au retour de Twitch, la gateway ajoute `?login=error` ou `?login=cancelled` à l'URL du front. Le
 * message est lu au premier rendu, puis le paramètre est retiré de l'URL.
 */
export function LoginNotice() {
  const [params, setParams] = useSearchParams()
  const [message] = useState(() => MESSAGES[params.get('login') ?? ''])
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

  return message ? (
    <p className="notice" role="alert">
      {message}
    </p>
  ) : null
}
