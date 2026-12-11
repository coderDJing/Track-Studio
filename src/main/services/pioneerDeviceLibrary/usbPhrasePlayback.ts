import { readFile } from 'node:fs/promises'
import { log } from '../../log'
import { projectRekordboxPhrase, type RekordboxPhraseEntry } from '../../../shared/rekordboxPhrase'
import { readUsbPhrase, type UsbPhraseDocument } from './usbAnlzPhrase'

function nativeRole(
  mood: UsbPhraseDocument['mood'],
  row: number[]
): Pick<RekordboxPhraseEntry, 'kind' | 'variant'> {
  const code = row[2]
  if (mood === 'high') {
    const k1 = row[3] & 255,
      k2 = row[4] & 255,
      k3 = row[9] & 255
    if (code === 2) {
      const variant = k2 === 0 && k3 <= 1 ? k3 + 1 : k2 === 1 && k3 === 0 ? 3 : 0
      return { kind: 'up', variant }
    }
    if (code === 3) return { kind: 'down', variant: 0 }
    return {
      kind: code === 1 ? 'intro' : code === 5 ? 'chorus' : 'outro',
      variant: k1 === 1 ? 1 : 2
    }
  }
  if (code >= 2 && code <= 7)
    return { kind: 'verse', variant: mood === 'mid' ? code - 1 : code <= 4 ? 1 : 2 }
  return {
    kind: code === 1 ? 'intro' : code === 8 ? 'bridge' : code === 9 ? 'chorus' : 'outro',
    variant: 0
  }
}

export function usbPhraseEntries(document: UsbPhraseDocument): RekordboxPhraseEntry[] {
  return document.rows.map((row, i) => ({
    ...nativeRole(document.mood, row),
    startBeat: row[1],
    endBeat: document.rows[i + 1]?.[1] ?? document.endBeat,
    fillStartBeat: (row[10] & 255) !== 0 ? row[11] : null
  }))
}

export async function readUsbPlaybackPhrase(
  analyzePath: string,
  grid: readonly { timeMs: number; bpm: number }[]
) {
  if (!grid.length || !/\.(?:dat|ext|2ex)$/i.test(analyzePath)) return undefined
  const phrasePath = /\.ext$/i.test(analyzePath)
    ? analyzePath
    : analyzePath.replace(/\.[^.]+$/, '.EXT')
  try {
    const document = readUsbPhrase(await readFile(phrasePath))
    return document ? projectRekordboxPhrase(usbPhraseEntries(document), grid) : undefined
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      log.error('[pioneer] 读取段落分析失败', phrasePath, error)
    return undefined
  }
}
