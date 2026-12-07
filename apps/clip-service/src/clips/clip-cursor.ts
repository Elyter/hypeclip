/** Position du dernier clip d'une page : la page suivante commence juste après. */
export interface ClipPosition {
  clipId: string
  confirmedAt: Date
}

// <confirmedAt en ms>.<clipId>, en base64url. Avec un clipId de 100 caractères au plus (limite de
// @hypeclip/twitch), le curseur reste sous les 200 caractères du contrat.
const DECODED = /^(\d{1,15})\.([\w-]{1,100})$/

/** Renvoie null si le curseur n'a pas été produit par encodeCursor. */
export function decodeCursor(cursor: string): ClipPosition | null {
  const match = DECODED.exec(Buffer.from(cursor, 'base64url').toString('utf8'))

  if (!match?.[1] || !match[2]) {
    return null
  }

  return { clipId: match[2], confirmedAt: new Date(Number(match[1])) }
}

export function encodeCursor(position: ClipPosition): string {
  return Buffer.from(`${position.confirmedAt.getTime()}.${position.clipId}`).toString('base64url')
}
