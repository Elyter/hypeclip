import { generateKeyPairSync } from 'node:crypto'

/** Paire de clés RSA de test, générée à la volée : aucune clé n'est commitée. */
export function generateTestKeys(modulusLength = 2048) {
  return generateKeyPairSync('rsa', {
    modulusLength,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  })
}
