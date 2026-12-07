import type { ChatMessageReceived } from '@hypeclip/contracts'

import { readFileSync } from 'node:fs'
import path from 'node:path'

// Les scénarios vivent dans l'ingestion (US12) : la détection les rejoue tels quels dans ses tests.
// eslint-disable-next-line unicorn/prefer-module -- les apps Nest sont compilées en CommonJS
const REPLAY_DIR = path.join(__dirname, '..', '..', '..', 'ingestion-service', 'replays')

/** Début des scénarios dans les tests : le temps du chat est celui-ci plus `offsetMs`. */
export const REPLAY_START_MS = Date.parse('2026-12-07T09:00:00.000Z')

/** `count` messages répartis régulièrement sur `durationMs`, à partir de `startMs`. */
export function burst(options: {
  channelId: string
  count: number
  durationMs: number
  startMs: number
}): ChatMessageReceived[] {
  return Array.from({ length: options.count }, (_, index) => ({
    authorId: `u${index % 50}`,
    channelId: options.channelId,
    channelLogin: 'test_channel',
    messageId: `burst-${options.startMs}-${index}`,
    sentAt: new Date(
      options.startMs + Math.floor((index * options.durationMs) / options.count),
    ).toISOString(),
    text: 'POG',
  }))
}

/**
 * Messages d'un scénario, tels que l'ingestion les publierait. `channelId` remplace celui du
 * fichier quand deux tests ne doivent pas partager d'état (Redis).
 */
export function loadReplayMessages(
  name: string,
  options: { channelId?: string; startMs?: number } = {},
): ChatMessageReceived[] {
  const [header, ...lines] = readFileSync(path.join(REPLAY_DIR, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
  const startMs = options.startMs ?? REPLAY_START_MS

  return lines.map((line, index) => ({
    authorId: line.authorId as string,
    channelId: options.channelId ?? (header?.channelId as string),
    channelLogin: header?.channelLogin as string,
    messageId: `${name}-${startMs}-${index}`,
    sentAt: new Date(startMs + (line.offsetMs as number)).toISOString(),
    text: line.text as string,
  }))
}
