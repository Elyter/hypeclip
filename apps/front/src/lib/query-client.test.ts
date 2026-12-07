import { describe, expect, it } from 'vitest'

import { ApiError } from '../api/client'
import { createQueryClient } from './query-client'

describe('createQueryClient', () => {
  const retry = createQueryClient().getDefaultOptions().queries?.retry

  it.each([
    { error: new ApiError(503), expected: true, failureCount: 0, name: 'une erreur 503' },
    { error: new TypeError('Failed to fetch'), expected: true, failureCount: 0, name: 'le réseau' },
    { error: new ApiError(503), expected: false, failureCount: 1, name: 'un second échec' },
    { error: new ApiError(400), expected: false, failureCount: 0, name: 'une erreur 400' },
    { error: new ApiError(429), expected: false, failureCount: 0, name: 'une erreur 429' },
  ])('nouvel essai après $name : $expected', ({ error, expected, failureCount }) => {
    expect(typeof retry).toBe('function')
    expect(typeof retry === 'function' && retry(failureCount, error)).toBe(expected)
  })
})
