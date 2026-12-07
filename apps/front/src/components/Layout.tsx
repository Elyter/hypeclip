import { NavLink, Outlet } from 'react-router'

/** Squelette commun à toutes les pages : en-tête, navigation, puis la page courante. */
export function Layout() {
  return (
    <>
      <header className="header">
        <NavLink className="brand" to="/">
          Hypeclip
        </NavLink>
        <nav aria-label="Navigation principale" className="nav">
          <NavLink end to="/">
            Fil
          </NavLink>
          <NavLink to="/settings">Ma chaîne</NavLink>
          <NavLink to="/admin">Administration</NavLink>
        </nav>
        {/* US1 : le bouton redirigera vers l'OAuth Twitch via user-service. */}
        <button className="button" disabled type="button">
          Se connecter avec Twitch
        </button>
      </header>
      <main className="main">
        <Outlet />
      </main>
    </>
  )
}
