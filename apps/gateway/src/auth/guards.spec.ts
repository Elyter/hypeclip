import { type ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { describe, expect, it, vi } from 'vitest'

import { generateTestKeys } from '../testing/tokens'
import { JwtAuthGuard } from './jwt-auth.guard'
import { RolesGuard } from './roles.guard'
import { TokenVerifier } from './token-verifier'

const handler = () => true

/** Un contexte WebSocket : les guards globaux s'y appliquent aussi. */
function wsContext(): ExecutionContext {
  return {
    getClass: () => Object,
    getHandler: () => handler,
    getType: () => 'ws',
    switchToHttp: () => {
      throw new TypeError('switchToHttp sur un socket')
    },
  } as unknown as ExecutionContext
}

describe('guards hors HTTP', () => {
  it('JwtAuthGuard refuse un WebSocket sans lire de token', () => {
    const guard = new JwtAuthGuard(
      new TokenVerifier([generateTestKeys().publicKey]),
      new Reflector(),
    )

    expect(guard.canActivate(wsContext())).toBe(false)
  })

  it('JwtAuthGuard laisse passer un gateway WebSocket marqué @Public()', () => {
    const reflector = new Reflector()
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true)
    const guard = new JwtAuthGuard(new TokenVerifier([]), reflector)

    expect(guard.canActivate(wsContext())).toBe(true)
  })

  it('RolesGuard refuse un WebSocket sur une route qui exige un rôle', () => {
    const reflector = new Reflector()
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin'])

    expect(new RolesGuard(reflector).canActivate(wsContext())).toBe(false)
  })
})
