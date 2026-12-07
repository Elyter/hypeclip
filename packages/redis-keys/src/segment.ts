// Un segment de clé ne contient que des caractères sûrs : ni ':', ni espace, ni motif glob.
// Un identifiant venu de l'extérieur (login, jti...) ne peut donc pas forger une autre clé.
const SAFE_SEGMENT = /^[\w-]{1,128}$/

export function segment(value: string): string {
  if (!SAFE_SEGMENT.test(value)) {
    throw new TypeError(`Segment de clé Redis invalide : ${JSON.stringify(value)}`)
  }

  return value
}
