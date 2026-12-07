import { channelLoginSchema, chatMessageReceivedSchema } from '@hypeclip/contracts'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

const SCENARIO_NAME = /^[a-z0-9-]{1,40}$/

/** Dossier des scénarios : replays/ à la racine de l'app, que l'on soit dans src/ ou dist/. */
// eslint-disable-next-line unicorn/prefer-module -- les apps Nest sont compilées en CommonJS
export const DEFAULT_REPLAY_DIR = path.join(__dirname, '..', '..', '..', 'replays')

const headerSchema = z.object({
  channelId: z.string().regex(/^\d{1,20}$/),
  channelLogin: channelLoginSchema,
  description: z.string().min(1),
})

const messageLineSchema = z.object({
  authorId: z.string().min(1),
  offsetMs: z.number().int().nonnegative(),
  // Même règle que le contrat (500 caractères en points de code) : on échoue au chargement,
  // pas au milieu d'un replay.
  text: chatMessageReceivedSchema.shape.text,
})

export type ReplayMessage = z.infer<typeof messageLineSchema>

export interface ReplayScenario {
  channelId: string
  channelLogin: string
  description: string
  messages: ReplayMessage[]
}

/** Noms des scénarios disponibles dans le dossier. */
export async function listReplays(dir = DEFAULT_REPLAY_DIR): Promise<string[]> {
  const files = await readdir(dir)

  return files
    .filter((file) => file.endsWith('.jsonl'))
    .map((file) => file.slice(0, -'.jsonl'.length))
    .toSorted((a, b) => a.localeCompare(b))
}

/** Charge un scénario par son nom (par exemple `spike`). Un nom n'est jamais un chemin. */
export async function loadReplay(name: string, dir = DEFAULT_REPLAY_DIR): Promise<ReplayScenario> {
  if (!SCENARIO_NAME.test(name)) {
    throw new Error(`Nom de scénario invalide : ${JSON.stringify(name)}`)
  }

  let content: string

  try {
    content = await readFile(path.join(dir, `${name}.jsonl`), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const available = await listReplays(dir)

      throw new Error(`Scénario inconnu : ${name}. Disponibles : ${available.join(', ')}`)
    }

    throw error
  }

  return parseReplay(content)
}

/**
 * Lit un fichier .jsonl : une ligne d'en-tête { channelId, channelLogin, description }, puis un message par
 * ligne { offsetMs, authorId, text } trié par offsetMs (millisecondes depuis le début).
 */
export function parseReplay(content: string): ReplayScenario {
  // On garde le numéro de ligne du fichier : les lignes vides sont ignorées mais comptées.
  const lines = content
    .split('\n')
    .map((text, index) => ({ number: index + 1, text }))
    .filter(({ text }) => text.trim() !== '')
  const [headerLine, ...messageLines] = lines

  if (headerLine === undefined) {
    throw new Error("Scénario vide : la ligne d'en-tête est absente")
  }

  const header = parseLine(headerSchema, headerLine.text, headerLine.number)
  const messages = messageLines.map(({ number, text }) =>
    parseLine(messageLineSchema, text, number),
  )

  for (const [index, message] of messages.entries()) {
    const previous = messages[index - 1]

    if (previous && message.offsetMs < previous.offsetMs) {
      throw new Error(
        `Ligne ${messageLines[index]?.number} : offsetMs ${message.offsetMs} est avant le message précédent`,
      )
    }
  }

  return { ...header, messages }
}

function parseLine<T extends z.ZodType>(schema: T, line: string, lineNumber: number): z.infer<T> {
  let json: unknown

  try {
    json = JSON.parse(line)
  } catch {
    throw new Error(`Ligne ${lineNumber} : JSON invalide`)
  }

  const result = schema.safeParse(json)

  if (!result.success) {
    throw new Error(`Ligne ${lineNumber} : ${z.prettifyError(result.error)}`)
  }

  return result.data
}
