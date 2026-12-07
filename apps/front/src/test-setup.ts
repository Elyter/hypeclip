import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Sans `globals: true`, Testing Library ne démonte pas les composants tout seul entre deux tests.
afterEach(() => {
  cleanup()
  // Les tests remplacent `fetch` par la fausse gateway (`vi.stubGlobal`).
  vi.unstubAllGlobals()
})
