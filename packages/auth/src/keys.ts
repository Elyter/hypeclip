import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'

const MIN_MODULUS_LENGTH = 2048
const keyIds = new WeakMap<KeyObject, string>()

/**
 * Identifiant d'une paire de clés, porté par le champ `kid` des tokens : l'empreinte RFC 7638 de la
 * clé publique (SHA-256 du JWK canonique, en base64url). La clé privée et la clé publique d'une même
 * paire ont le même identifiant, ce qui permet à la gateway de choisir la bonne clé pendant une rotation.
 */
export function keyId(key: KeyObject): string {
  const cached = keyIds.get(key)

  if (cached) {
    return cached
  }

  const publicKey = key.type === 'private' ? createPublicKey(key) : key
  const { e, n } = publicKey.export({ format: 'jwk' })
  // RFC 7638 : membres obligatoires seulement, dans l'ordre lexicographique, sans espace.
  const id = createHash('sha256')
    .update(JSON.stringify({ e, kty: 'RSA', n }))
    .digest('base64url')

  keyIds.set(key, id)

  return id
}

/** Charge la clé privée RSA qui signe les JWT. Réservé à `user-service`. */
export function loadPrivateKey(pem: string): KeyObject {
  return assertRsaKey(createPrivateKey(pem), 'privée')
}

/** Charge la clé publique RSA qui vérifie les JWT. */
export function loadPublicKey(pem: string): KeyObject {
  // createPublicKey accepte aussi une clé privée et en dérive la publique : on refuse, pour qu'une
  // clé privée ne se retrouve jamais dans la configuration de la gateway par erreur.
  if (pem.includes('PRIVATE KEY')) {
    throw new Error('Clé publique attendue, clé privée reçue')
  }

  return assertRsaKey(createPublicKey(pem), 'publique')
}

/**
 * Lit une clé PEM passée par variable d'environnement. Deux formes sont acceptées : le PEM
 * encodé en base64 sur une ligne (ce que produit `pnpm jwt:keys`), ou le PEM lui-même, dont les
 * retours à la ligne peuvent être écrits `\n`.
 */
export function readPemFromEnv(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name]?.trim()

  if (!value) {
    throw missingKeyError(name)
  }

  const pem = value.includes('-----BEGIN')
    ? value
    : Buffer.from(value, 'base64').toString('utf8').trim()

  return pem.replaceAll(String.raw`\n`, '\n')
}

/**
 * Lit une liste de clés PEM séparées par des virgules, chacune sous l'une des formes acceptées par
 * readPemFromEnv. Sert pendant une rotation : `JWT_PUBLIC_KEY=<nouvelle>,<ancienne>`.
 */
export function readPemsFromEnv(name: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const values = (env[name] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)

  if (values.length === 0) {
    throw missingKeyError(name)
  }

  return values.map((value) => readPemFromEnv(name, { [name]: value }))
}

function assertRsaKey(key: KeyObject, kind: string): KeyObject {
  const modulusLength = key.asymmetricKeyDetails?.modulusLength ?? 0

  if (key.asymmetricKeyType !== 'rsa' || modulusLength < MIN_MODULUS_LENGTH) {
    throw new Error(`Clé ${kind} RSA de ${MIN_MODULUS_LENGTH} bits ou plus attendue (RS256)`)
  }

  return key
}

function missingKeyError(name: string): Error {
  return new Error(`${name} manquante : lancer \`pnpm jwt:keys\` puis relancer (docs/auth.md)`)
}
