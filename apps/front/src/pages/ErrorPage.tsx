import { useEffect } from 'react'
import { isRouteErrorResponse, Link, useRouteError } from 'react-router'

/** Affichée quand une page lève une erreur, à la place de l'écran d'erreur par défaut de React Router. */
export function ErrorPage() {
  const error = useRouteError()

  useEffect(() => {
    // Garde une trace de la cause : l'utilisateur, lui, ne voit qu'un message générique en prod.
    console.error(error)
  }, [error])

  return (
    <section>
      <h1>Oups</h1>
      <p>{describeError(error)}</p>
      <p>
        <Link to="/">Retour au fil</Link>
      </p>
    </section>
  )
}

function describeError(error: unknown): string {
  if (isRouteErrorResponse(error)) {
    return `${String(error.status)} ${error.statusText}`
  }

  if (import.meta.env.DEV && error instanceof Error) {
    return error.message
  }

  return 'Une erreur inattendue est survenue.'
}
