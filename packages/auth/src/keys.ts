import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'

const MIN_MODULUS_LENGTH = 2048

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
    throw new Error(`${name} manquante : lancer \`pnpm jwt:keys\` puis relancer (docs/auth.md)`)
  }

  const pem = value.includes('-----BEGIN')
    ? value
    : Buffer.from(value, 'base64').toString('utf8').trim()

  return pem.replaceAll(String.raw`\n`, '\n')
}

function assertRsaKey(key: KeyObject, kind: string): KeyObject {
  const modulusLength = key.asymmetricKeyDetails?.modulusLength ?? 0

  if (key.asymmetricKeyType !== 'rsa' || modulusLength < MIN_MODULUS_LENGTH) {
    throw new Error(`Clé ${kind} RSA de ${MIN_MODULUS_LENGTH} bits ou plus attendue (RS256)`)
  }

  return key
}
