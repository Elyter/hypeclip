// Génère la paire de clés RS256 des JWT et l'écrit dans .env (jamais commité) :
//   JWT_PRIVATE_KEY : clé privée, transmise à user-service seulement
//   JWT_PUBLIC_KEY  : clé publique, transmise à la gateway
// Les clés sont des PEM encodés en base64, sur une ligne, lus par readPemFromEnv (@hypeclip/auth).
//
//   node scripts/jwt-keys.mjs              crée les clés, refuse d'écraser des clés existantes
//   node scripts/jwt-keys.mjs --if-missing ne fait rien si les clés existent déjà
//   node scripts/jwt-keys.mjs --force      remplace les clés : tous les tokens émis deviennent invalides
//
// Écrit en Node, sans dépendance ni shell POSIX : le script marche aussi sous Windows.
import { generateKeyPairSync } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

const NAMES = ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY']
const envPath = join(import.meta.dirname, '..', '.env')
const args = new Set(process.argv.slice(2))

if (!existsSync(envPath)) {
  console.error('.env introuvable : cp .env.example .env, puis relancer.')
  process.exit(1)
}

const lines = readFileSync(envPath, 'utf8').split(/\r?\n/)
const valueOf = (name) =>
  lines
    .find((line) => line.startsWith(`${name}=`))
    ?.slice(name.length + 1)
    .trim()
const present = NAMES.filter((name) => valueOf(name))

if (present.length === NAMES.length && !args.has('--force')) {
  if (args.has('--if-missing')) {
    process.exit(0)
  }

  console.error(
    'Les clés JWT existent déjà dans .env. --force les remplace (les tokens émis deviennent invalides).',
  )
  process.exit(1)
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})
const values = {
  JWT_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
  JWT_PUBLIC_KEY: Buffer.from(publicKey).toString('base64'),
}

let output = lines.map((line) => {
  const name = NAMES.find((candidate) => line.startsWith(`${candidate}=`))

  return name ? `${name}=${values[name]}` : line
})
const missing = NAMES.filter((name) => !lines.some((line) => line.startsWith(`${name}=`)))

if (missing.length > 0) {
  // Garde la ligne vide finale du fichier à la fin.
  while (output.length > 0 && output.at(-1) === '') {
    output.pop()
  }

  output = [...output, '', ...missing.map((name) => `${name}=${values[name]}`), '']
}

writeFileSync(envPath, output.join('\n'))
// .env contient maintenant la clé privée : lisible par son seul propriétaire (sans effet sous Windows).
chmodSync(envPath, 0o600)
console.log('Clés JWT RS256 écrites dans .env (JWT_PRIVATE_KEY, JWT_PUBLIC_KEY).')
