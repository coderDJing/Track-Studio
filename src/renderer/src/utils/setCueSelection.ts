import type { ISongInfo } from 'src/types/globals'
import type { SetCueAnswer, SetCuePreview } from '@shared/setCueSelection'
import {
  applySetCueChoice,
  markedSetRows,
  type SetCueSource,
  type SetCueRow
} from '@shared/setCueSelection'

export async function chooseSetCueRows(rows: SetCueRow[], total: number) {
  if (!rows.length) return new Set<number>()
  const { default: showDialog } = await import('@renderer/components/setCueDialog')
  return showDialog(rows, total)
}

// Indices identify occurrences, even when several selected rows point at the same file.
export async function chooseSetCueSongs<T extends SetCueSource>(
  songs: readonly T[]
): Promise<T[] | null> {
  const rows = markedSetRows(songs)
  if (!rows.length) return [...songs]
  const selection = await chooseSetCueRows(rows, songs.length)
  return selection && applySetCueChoice(songs, selection)
}

export async function runSetCueImport<T extends { status: string }>(
  run: (answer?: SetCueAnswer) => Promise<T | SetCuePreview>
): Promise<T | null> {
  let result = await run()
  while (result.status === 'choose-cues' && 'rows' in result) {
    const selected = await chooseSetCueRows(result.rows, result.total)
    if (!selected) return null
    result = await run({ revision: result.revision, inherit: [...selected] })
  }
  return result as T
}

export const buildSongAnalysisSnapshot = (song: ISongInfo) => ({
  key: song.key,
  keyAnalysisAlgorithmVersion: song.keyAnalysisAlgorithmVersion,
  energyScore: song.energyScore,
  energyAlgorithmVersion: song.energyAlgorithmVersion,
  energyAnalysis: song.energyAnalysis,
  hotCues: Array.isArray(song.hotCues) ? song.hotCues.map((cue) => ({ ...cue })) : [],
  memoryCues: Array.isArray(song.memoryCues) ? song.memoryCues.map((cue) => ({ ...cue })) : []
})
