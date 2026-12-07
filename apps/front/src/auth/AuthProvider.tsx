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
    let inFlight: Promise<boolean> | undefined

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
      clearTimeout(timer.current)
      const delay = Date.parse(access.accessTokenExpiresAt) - Date.now() - REFRESH_MARGIN_MS
      timer.current = setTimeout(() => void renew(), Math.max(0, delay))

      return true
    }

    // Un seul renouvellement à la fois dans l'onglet (timer et 401 simultanés).
    const renew = (): Promise<boolean> => {
      inFlight ??= refreshAccess()
        .catch(() => null)
        .then(apply)
        .finally(() => {
          inFlight = undefined
        })

      return inFlight
    }

    setUnauthorizedHandler(renew)
    void renew()

    return () => {
      active = false
      clearTimeout(timer.current)
      setUnauthorizedHandler(undefined)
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
