import jwt from 'jsonwebtoken'
// Copie temporaire de la vérification de @hypeclip/auth (PR #35, head 0ffc0fa) : mêmes constantes,
// mêmes claims, même choix de clé par `kid`. À supprimer quand le package sera mergé : importer
// verifyAccessToken, keyId et loadPublicKey depuis @hypeclip/auth à la place.
import { createHash, createPublicKey, KeyObject } from 'node:crypto'
import { z } from 'zod'

/** Seul algorithme accepté : signature RSA, la gateway n'a que la clé publique. */
export const JWT_ALGORITHM = 'RS256'
export const JWT_ISSUER = 'hypeclip-user-service'
export const JWT_AUDIENCE = 'hypeclip'

const MIN_MODULUS_LENGTH = 2048
const keyIds = new WeakMap<KeyObject, string>()

/** Rôles d'un utilisateur, comme `roleSchema` de @hypeclip/contracts (PR #35). */
export const roleSchema = z.enum(['admin', 'streamer', 'viewer'])

export type Role = z.infer<typeof roleSchema>

/** Ce que porte un access token, en plus des champs standards (iss, aud, iat, exp). */
export const accessTokenClaimsSchema = z.object({
  role: roleSchema,
  sub: z.uuid(),
})

export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>

/** Le token est absent, mal formé, expiré, mal signé ou ne respecte pas le contrat. */
export class InvalidTokenError extends Error {
  override name = 'InvalidTokenError'
}

/**
 * Décode une clé PEM passée par variable d'environnement : le PEM encodé en base64 sur une ligne
 * (ce que produit `pnpm jwt:keys`), ou le PEM lui-même, dont les retours à la ligne peuvent être
 * écrits `\n`.
 */
export function decodePem(value: string): string {
  const pem = value.includes('-----BEGIN')
    ? value
    : Buffer.from(value, 'base64').toString('utf8').trim()

  return pem.replaceAll(String.raw`\n`, '\n')
}

/**
 * Identifiant d'une paire de clés, porté par le champ `kid` des tokens : l'empreinte RFC 7638 de la
 * clé publique (SHA-256 du JWK canonique, en base64url). Identique pour la clé privée et la clé
 * publique d'une même paire.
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

/** Charge la clé publique RSA qui vérifie les JWT. Refuse une clé privée. */
export function loadPublicKey(pem: string): KeyObject {
  // createPublicKey accepte aussi une clé privée et en dérive la publique : on refuse, pour qu'une
  // clé privée ne se retrouve jamais dans la configuration de la gateway par erreur.
  if (pem.includes('PRIVATE KEY')) {
    throw new Error('Clé publique attendue, clé privée reçue')
  }

  const key = createPublicKey(pem)
  const modulusLength = key.asymmetricKeyDetails?.modulusLength ?? 0

  if (key.asymmetricKeyType !== 'rsa' || modulusLength < MIN_MODULUS_LENGTH) {
    throw new Error(`Clé publique RSA de ${MIN_MODULUS_LENGTH} bits ou plus attendue (RS256)`)
  }

  return key
}

/**
 * Vérifie un access token et renvoie ses claims. Lève InvalidTokenError sinon. La clé est choisie
 * parmi `publicKeys` d'après le `kid` du token : pendant une rotation, la gateway accepte l'ancienne
 * et la nouvelle clé. Un token sans `kid` est refusé.
 */
export function verifyAccessToken(
  token: string,
  publicKeys: KeyObject | readonly KeyObject[],
): AccessTokenClaims {
  const kid = jwt.decode(token, { complete: true })?.header.kid
  const keys = publicKeys instanceof KeyObject ? [publicKeys] : publicKeys
  const publicKey = kid ? keys.find((key) => keyId(key) === kid) : undefined

  if (!publicKey) {
    throw new InvalidTokenError('Token sans kid ou signé par une clé inconnue')
  }

  let payload: unknown

  try {
    payload = jwt.verify(token, publicKey, {
      // Liste fermée : empêche un token `alg: none` ou HS256 signé avec la clé publique.
      algorithms: [JWT_ALGORITHM],
      audience: JWT_AUDIENCE,
      issuer: JWT_ISSUER,
    })
  } catch (error) {
    throw new InvalidTokenError('Token invalide', { cause: error })
  }

  const result = accessTokenClaimsSchema.safeParse(payload)

  if (!result.success) {
    throw new InvalidTokenError('Claims du token invalides', { cause: result.error })
  }

  return result.data
}
