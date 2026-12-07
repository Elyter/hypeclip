import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { listReplays, loadReplay, parseReplay } from './replay-file'

const HEADER = '{"channelId":"900000009","channelLogin":"replay_test","description":"test"}'
const line = (offsetMs: number, text = 'salut') =>
  JSON.stringify({ authorId: 'u1', offsetMs, text })

describe('parseReplay', () => {
  it('lit un en-tête puis les messages', () => {
    const scenario = parseReplay([HEADER, line(0), line(1500, 'POG')].join('\n'))

    expect(scenario.channelId).toBe('900000009')
    expect(scenario.description).toBe('test')
    expect(scenario.messages).toEqual([
      { authorId: 'u1', offsetMs: 0, text: 'salut' },
      { authorId: 'u1', offsetMs: 1500, text: 'POG' },
    ])
  })

  it('ignore les lignes vides, dont celle de fin de fichier', () => {
    expect(parseReplay(`${HEADER}\n\n${line(0)}\n\n`).messages).toHaveLength(1)
  })

  it('accepte un scénario sans message', () => {
    expect(parseReplay(HEADER).messages).toEqual([])
  })

  it('accepte deux messages au même instant', () => {
    expect(parseReplay([HEADER, line(10), line(10)].join('\n')).messages).toHaveLength(2)
  })

  it('refuse un fichier vide', () => {
    expect(() => parseReplay('')).toThrow(/vide/)
  })

  it.each([
    ['un en-tête sans channelId', '{"channelLogin":"a","description":"test"}', /Ligne 1/],
    ['un en-tête sans channelLogin', '{"channelId":"1","description":"test"}', /Ligne 1/],
    [
      'un channelId non numérique',
      '{"channelId":"abc","channelLogin":"a","description":"test"}',
      /Ligne 1/,
    ],
    ["un en-tête qui n'est pas du JSON", 'pas du json', /Ligne 1 : JSON invalide/],
  ])('refuse %s', (_label, header, message) => {
    expect(() => parseReplay(header)).toThrow(message)
  })

  it('donne le numéro de la ligne fautive', () => {
    expect(() => parseReplay([HEADER, line(0), '{"offsetMs":-5}'].join('\n'))).toThrow(/Ligne 3/)
  })

  it('compte les lignes vides dans le numéro de ligne', () => {
    expect(() => parseReplay([HEADER, '', '{"offsetMs":-5}'].join('\n'))).toThrow(/Ligne 3/)
    expect(() => parseReplay([HEADER, line(2000), '', line(1000)].join('\n'))).toThrow(
      /Ligne 4 : offsetMs 1000 est avant/,
    )
  })

  it.each([
    ['un offset négatif', line(-1)],
    ['un offset décimal', line(1.5)],
    ['un texte de plus de 500 caractères', line(0, 'a'.repeat(501))],
  ])('refuse %s', (_label, message) => {
    expect(() => parseReplay([HEADER, message].join('\n'))).toThrow(/Ligne 2/)
  })

  it('accepte 500 emojis, comme le contrat', () => {
    expect(() => parseReplay([HEADER, line(0, '😀'.repeat(500))].join('\n'))).not.toThrow()
  })

  it('refuse des messages qui ne sont pas triés par offset', () => {
    expect(() => parseReplay([HEADER, line(2000), line(1000)].join('\n'))).toThrow(
      /Ligne 3 : offsetMs 1000 est avant/,
    )
  })
})

describe('loadReplay', () => {
  it('charge un scénario fourni avec le service', async () => {
    const scenario = await loadReplay('calm')

    expect(scenario.channelId).toBe('900000001')
    expect(scenario.messages.length).toBeGreaterThan(0)
  })

  it('liste les scénarios disponibles', async () => {
    expect(await listReplays()).toEqual(['calm', 'raid', 'slow-rise', 'spike'])
  })

  it('propose les scénarios disponibles quand le nom est inconnu', async () => {
    await expect(loadReplay('inexistant')).rejects.toThrow(
      'Scénario inconnu : inexistant. Disponibles : calm, raid, slow-rise, spike',
    )
  })

  it.each(['../package', '..', 'a/b', 'Spike', '', 'a.b'])(
    'refuse le nom %j, qui pourrait sortir du dossier',
    async (name) => {
      await expect(loadReplay(name)).rejects.toThrow(/Nom de scénario invalide/)
    },
  )

  it('charge depuis un autre dossier', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'replay-'))

    await writeFile(path.join(dir, 'mini.jsonl'), `${HEADER}\n${line(0)}\n`)

    const scenario = await loadReplay('mini', dir)

    expect(scenario.messages).toHaveLength(1)
  })

  it('signale un fichier invalide au lieu de le rejouer', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'replay-'))

    await writeFile(path.join(dir, 'cassé.jsonl'), 'pas du json')
    await writeFile(path.join(dir, 'casse.jsonl'), `${HEADER}\n${line(5)}\n${line(1)}\n`)

    await expect(loadReplay('casse', dir)).rejects.toThrow(/Ligne 3/)
  })
})
