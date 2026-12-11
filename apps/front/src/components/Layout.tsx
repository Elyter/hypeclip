import { NavLink, Outlet } from 'react-router'

import { AuthButton } from './AuthButton'
import { LoginNotice } from './LoginNotice'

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
        <AuthButton />
      </header>
      <main className="main">
        <LoginNotice />
        <Outlet />
      </main>
    </>
  )
}
