import type { ISongInfo } from 'src/types/globals'
import { isRekordboxExternalPlaybackSource } from './rekordboxExternalSource'

// A smart playlist can carry the source on the row. Older snapshots may only have the list key.
export function externalDjSourceName(
  listUUID: string | null | undefined,
  song: ISongInfo | null | undefined
) {
  const kind =
    song?.externalLibraryKind ||
    listUUID
      ?.trim()
      .match(/^(serato|traktor|engineDj):/i)?.[1]
      .toLowerCase()
  if (kind === 'serato') return 'Serato'
  if (kind === 'traktor') return 'Traktor'
  if (kind === 'engineDj' || kind === 'enginedj') return 'Engine DJ'
  return ''
}

export function isExternalDjPlaybackSource(
  listUUID: string | null | undefined,
  song: ISongInfo | null | undefined
) {
  return (
    Boolean(externalDjSourceName(listUUID, song)) ||
    isRekordboxExternalPlaybackSource(listUUID, song)
  )
}
