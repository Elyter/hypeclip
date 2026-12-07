import { type AuthAccess, type User } from '@hypeclip/contracts'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { loginUrl, logoutRequest, REFRESH_MARGIN_MS, refreshAccess } from '../api/auth'
import { setAccessToken, setUnauthorizedHandler } from './access-token'

/**
 * Délais entre deux essais après une panne passagère du renouvellement. Les premiers tiennent dans
 * les 30 s de grâce de user-service : un renouvellement perdu en route est rattrapé sans déconnexion.
 */
const RETRY_DELAYS_MS = [2000, 5000, 15_000, 30_000, 60_000] as const

export type AuthContextValue = AuthState & {
  /** Lien « Se connecter avec Twitch » (navigation pleine page vers la gateway). */
  loginUrl: string
  logout: () => Promise<void>
}

export type AuthState =
  { status: 'anonymous' } | { status: 'authenticated'; user: User } | { status: 'loading' }

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

/**
 * La session de l'utilisateur (US1). Au chargement, elle redemande un access token avec le cookie
 * de session, puis le renouvelle une minute avant son expiration, et sur un 401 du client API.
 *
 * Seul un 401 déconnecte. Une panne passagère (réseau, gateway indisponible) garde l'état en place
 * et réessaie, plus tôt si le navigateur retrouve le réseau.
 */
export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const signOut = useCallback(() => {
    clearTimeout(timer.current)
    setAccessToken(undefined)
    setState({ status: 'anonymous' })
  }, [])

  useEffect(() => {
    let active = true
    let failures = 0
    let inFlight: Promise<boolean> | undefined

    const schedule = (delay: number) => {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void renew(), Math.max(0, delay))
    }

    const apply = (access: AuthAccess | null): boolean => {
      if (!active) {
        return false
      }

      if (!access) {
        signOut()

        return false
      }

      setAccessToken(access.accessToken)
      setState({ status: 'authenticated', user: access.user })
      schedule(Date.parse(access.accessTokenExpiresAt) - Date.now() - REFRESH_MARGIN_MS)

      return true
    }

    const retryLater = () => {
      if (!active) {
        return
      }

      schedule(RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)] ?? 60_000)
      failures++
      // Au premier chargement, le visiteur voit le bouton de connexion pendant les nouveaux essais.
      setState((current) => (current.status === 'loading' ? { status: 'anonymous' } : current))
    }

    // Un seul renouvellement à la fois dans l'onglet (timer et 401 simultanés).
    const renew = (): Promise<boolean> => {
      inFlight ??= refreshAccess()
        .then(
          (access) => {
            failures = 0

            return apply(access)
          },
          () => {
            retryLater()

            return false
          },
        )
        .finally(() => {
          inFlight = undefined
        })

      return inFlight
    }

    // Réseau retrouvé : inutile d'attendre la fin du délai si un essai a échoué.
    const onOnline = () => {
      if (failures > 0) {
        void renew()
      }
    }

    setUnauthorizedHandler(renew)
    globalThis.addEventListener('online', onOnline)
    void renew()

    return () => {
      active = false
      clearTimeout(timer.current)
      setUnauthorizedHandler(undefined)
      globalThis.removeEventListener('online', onOnline)
    }
  }, [signOut])

  const logout = useCallback(async () => {
    signOut()
    await logoutRequest()
  }, [signOut])

  const value = useMemo(() => ({ ...state, loginUrl: loginUrl(), logout }), [state, logout])

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)

  if (!value) {
    throw new Error('useAuth doit être utilisé sous AuthProvider')
  }

  return value
}
