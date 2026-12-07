// Génère les scénarios de chat rejoués par l'ingestion (CHAT_SOURCE=replay).
// Le résultat est déterministe (graine fixe) et versionné dans replays/ : relancer le script
// ne change rien tant que ce fichier ne change pas. Usage : pnpm replays:generate
//
// Format d'un fichier .jsonl : une première ligne d'en-tête {channelId, channelLogin, description}, puis un
// message par ligne {offsetMs, authorId, text}, triés par offsetMs (millisecondes depuis le début).
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const OUTPUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'replays')
const DURATION_SECONDS = 600

/** Générateur pseudo-aléatoire à graine (mulberry32) : même graine, même suite. */
function createRandom(seed) {
  let state = seed

  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Tirage de Poisson (Knuth) pour les petits débits, approximation normale au-delà. */
function poisson(random, lambda) {
  if (lambda > 30) {
    const gaussian = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())

    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * gaussian))
  }

  const limit = Math.exp(-lambda)
  let count = 0
  let product = random()

  while (product > limit) {
    count += 1
    product *= random()
  }

  return count
}

const pick = (random, list) => list[Math.floor(random() * list.length)]

const CHATTERS = Array.from({ length: 60 }, (_, index) => `u${String(index + 1).padStart(3, '0')}`)
const RAIDERS = Array.from({ length: 250 }, (_, index) => `r${String(index + 1).padStart(3, '0')}`)

const NORMAL_TEXTS = [
  'salut tout le monde',
  'bonne game',
  'il est où le boss ?',
  'ça lag chez moi ou pas',
  'lol',
  'première fois ici, très sympa',
  "quelqu'un connaît le nom de la musique ?",
  'bien joué',
  'on est combien ce soir ?',
  'GG',
  'je vais chercher à manger, je reviens',
  'cette map est trop dure',
  'oui oui',
  'haha pas mal',
  'tu joues depuis longtemps ?',
]
const HYPE_TEXTS = [
  'POG',
  'POGGERS',
  'PogChamp',
  'KEKW',
  'OMEGALUL',
  'LETS GOOOO',
  'NO WAY',
  'CLIP IT',
  'INSANE',
  'WTF',
  '🔥🔥🔥',
]
const RAID_TEXTS = ['Welcome raiders <3', 'RAID !!! <3 <3', 'hello from the raid']

/**
 * Construit les messages à partir d'une fonction de débit (messages par seconde à l'instant t).
 * `chooseMessage(random, t)` renvoie `{ authorId, text }`.
 */
function buildMessages({ chooseMessage, rate, seed }) {
  const random = createRandom(seed)
  const messages = []

  for (let second = 0; second < DURATION_SECONDS; second += 1) {
    const count = poisson(random, rate(second))

    for (let index = 0; index < count; index += 1) {
      const offsetMs = second * 1000 + Math.floor(random() * 1000)

      messages.push({ offsetMs, ...chooseMessage(random, second) })
    }
  }

  return messages.toSorted((a, b) => a.offsetMs - b.offsetMs)
}

const normalMessage = (random) => ({
  authorId: pick(random, CHATTERS),
  text: pick(random, NORMAL_TEXTS),
})

const scenarios = {
  // Chat tranquille : aucun moment fort ne doit en sortir.
  calm: {
    channelId: '900000001',
    channelLogin: 'replay_calm',
    description: 'Chat calme pendant 10 min (environ 0,5 message par seconde).',
    messages: buildMessages({ chooseMessage: normalMessage, rate: () => 0.5, seed: 1 }),
  },

  // Raid : une autre chaîne envoie ses spectateurs. Beaucoup de comptes différents, textes quasi identiques.
  raid: {
    channelId: '900000004',
    channelLogin: 'replay_raid',
    description:
      'Raid à 5 min : environ 450 messages en 6 s venus de plus de 200 comptes différents, textes quasi identiques.',
    messages: buildMessages({
      chooseMessage: (random, second) => {
        if (second >= 300 && second < 306) {
          return { authorId: pick(random, RAIDERS), text: pick(random, RAID_TEXTS) }
        }

        return normalMessage(random)
      },
      rate: (second) => {
        if (second >= 300 && second < 306) return 70
        if (second >= 306 && second < 336) return 6

        return 2
      },
      seed: 4,
    }),
  },

  // Montée lente : le débit passe de 2 à 10 msg/s sur 9 min, sans jamais de saut brusque.
  'slow-rise': {
    channelId: '900000003',
    channelLogin: 'replay_slow_rise',
    description: 'Montée lente : de 2 à 10 messages par seconde sur 9 min, sans pic.',
    messages: buildMessages({
      chooseMessage: (random, second) =>
        random() < second / 900
          ? { authorId: pick(random, CHATTERS), text: pick(random, HYPE_TEXTS) }
          : normalMessage(random),
      rate: (second) => 2 + (Math.min(second, 540) / 540) * 8,
      seed: 3,
    }),
  },

  // Pic franc : 2 msg/s, puis un pic net à 5 min (jusqu'à 40 msg/s pendant 20 s), puis retour au calme.
  spike: {
    channelId: '900000002',
    channelLogin: 'replay_spike',
    description:
      'Pic franc à 5 min : de 2 à 40 messages par seconde pendant 20 s, puis retour à 2.',
    messages: buildMessages({
      chooseMessage: (random, second) =>
        second >= 300 && second < 330 && random() < 0.7
          ? { authorId: pick(random, CHATTERS), text: pick(random, HYPE_TEXTS) }
          : normalMessage(random),
      rate: (second) => {
        if (second < 300 || second >= 330) return 2
        if (second < 305) return 2 + (second - 300) * 7.6
        if (second < 320) return 40

        return 40 - (second - 320) * 3.8
      },
      seed: 2,
    }),
  },
}

mkdirSync(OUTPUT_DIR, { recursive: true })

for (const [name, { channelId, channelLogin, description, messages }] of Object.entries(
  scenarios,
)) {
  const lines = [
    JSON.stringify({ channelId, channelLogin, description }),
    ...messages.map(({ authorId, offsetMs, text }) => JSON.stringify({ authorId, offsetMs, text })),
  ]

  writeFileSync(path.join(OUTPUT_DIR, `${name}.jsonl`), `${lines.join('\n')}\n`)
  process.stdout.write(`${name}: ${messages.length} messages\n`)
}
