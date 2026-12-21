import { createHash } from 'node:crypto'
import {
  applySetCueChoice,
  markedSetRows,
  type SetCueSource,
  type SetCueAnswer,
  type SetCuePreview
} from '../../shared/setCueSelection'

// For imports whose source is hydrated in main, return a preview before copying.
// Recheck source order and Cue data on confirmation, without holding a device lock.
export function prepareSetCueImport<T extends SetCueSource & { filePath: string }>(
  songs: T[],
  answer?: SetCueAnswer
): SetCuePreview | { status: 'ready'; songs: T[] } {
  const rows = markedSetRows(songs)
  if (!rows.length) return { status: 'ready', songs }
  const revision = createHash('sha256')
    .update(
      JSON.stringify(
        songs.map((song) => [song.filePath, song.title, song.artist, song.hotCues, song.memoryCues])
      )
    )
    .digest('hex')
  if (answer?.revision !== revision || !Array.isArray(answer.inherit)) {
    return { status: 'choose-cues', revision, rows, total: songs.length }
  }
  const selected = new Set(answer.inherit)
  return {
    status: 'ready',
    songs: applySetCueChoice(songs, selected)
  }
}
