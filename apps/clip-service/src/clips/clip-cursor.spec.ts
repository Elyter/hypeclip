import { clipCursorSchema } from '@hypeclip/contracts'
import { describe, expect, it } from 'vitest'

import { decodeCursor, encodeCursor } from './clip-cursor'

describe('curseur du fil', () => {
  it('retrouve la position encodée', () => {
    const position = { clipId: 'Abc-123_x', confirmedAt: new Date('2026-12-07T12:00:00.123Z') }

    expect(decodeCursor(encodeCursor(position))).toEqual(position)
  })

  it('reste dans la limite du contrat avec un clipId de 100 caractères', () => {
    const cursor = encodeCursor({ clipId: 'a'.repeat(100), confirmedAt: new Date(8.64e15) })

    expect(clipCursorSchema.safeParse(cursor).success).toBe(true)
    expect(decodeCursor(cursor)).not.toBeNull()
  })

  it.each(['', 'bm9wZQ', Buffer.from('12.a/b').toString('base64url')])(
    'refuse un curseur qui n’en est pas un (%s)',
    (cursor) => {
      expect(decodeCursor(cursor)).toBeNull()
    },
  )
})
