import { isRouteErrorResponse, Link, useRouteError } from 'react-router'

/** Affichée quand une page lève une erreur, à la place de l'écran d'erreur par défaut de React Router. */
export function ErrorPage() {
  const error = useRouteError()
  const message = isRouteErrorResponse(error)
    ? `${String(error.status)} ${error.statusText}`
    : 'Une erreur inattendue est survenue.'

  return (
    <section className="main">
      <h1>Oups</h1>
      <p>{message}</p>
      <p>
        <Link to="/">Retour au fil</Link>
      </p>
    </section>
  )
}
