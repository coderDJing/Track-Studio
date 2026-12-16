import type { ComputedRef, Ref } from 'vue'
import type { ISongInfo } from '../../../../../../types/globals'
import type { BpmFixTrackSource } from '@shared/bpmFix'
import type { SavedSongFilter } from '@renderer/stores/savedSongFilters'
import libraryUtils from '@renderer/utils/libraryUtils'
import { uniqueRendererFilePaths } from '@renderer/utils/filePathComparison'

export type SavedFilterContextMenuGuard = {
  active: ComputedRef<boolean>
  query: ComputedRef<SavedSongFilter | undefined>
  sourceChanging: Ref<boolean>
  sourceRevision: Ref<number>
}

export type LocalSavedFilterLibrary =
  'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'

export const resolveLocalSavedFilterLibrary = (
  value: string | undefined
): LocalSavedFilterLibrary | null => {
  if (
    value === 'FilterLibrary' ||
    value === 'CuratedLibrary' ||
    value === 'SetLibrary' ||
    value === 'MixtapeLibrary'
  ) {
    return value
  }
  return null
}

export const collectSavedFilterSourceUuids = (songs: ISongInfo[]): string[] =>
  Array.from(
    new Set(
      songs
        .map((song) => String(song.savedFilterSourceUuid || '').trim())
        .filter((uuid) => uuid.length > 0)
    )
  )

export const groupSavedFilterSongsBySourceUuid = (
  songs: ISongInfo[]
): Array<{ sourceUuid: string; songs: ISongInfo[] }> => {
  const groups = new Map<string, ISongInfo[]>()
  for (const song of songs) {
    const sourceUuid = String(song.savedFilterSourceUuid || '').trim()
    if (!sourceUuid) continue
    const list = groups.get(sourceUuid)
    if (list) list.push(song)
    else groups.set(sourceUuid, [song])
  }
  return [...groups.entries()].map(([sourceUuid, groupedSongs]) => ({
    sourceUuid,
    songs: groupedSongs
  }))
}

export const groupSavedFilterPathsBySongListPath = (
  songs: ISongInfo[]
): Array<{ songListPath: string | undefined; sourceUuids: string[]; filePaths: string[] }> => {
  const groups = new Map<
    string,
    { songListPath?: string; sourceUuids: Set<string>; filePaths: string[] }
  >()
  for (const song of songs) {
    const filePath = String(song.filePath || '').trim()
    if (!filePath) continue
    const sourceUuid = String(song.savedFilterSourceUuid || '').trim()
    const songListPath = sourceUuid
      ? libraryUtils.findDirPathByUuid(sourceUuid) || undefined
      : undefined
    const key = songListPath || ''
    let group = groups.get(key)
    if (!group) {
      group = { songListPath, sourceUuids: new Set<string>(), filePaths: [] }
      groups.set(key, group)
    }
    if (sourceUuid) group.sourceUuids.add(sourceUuid)
    group.filePaths.push(filePath)
  }
  return [...groups.values()].map((group) => ({
    songListPath: group.songListPath,
    sourceUuids: [...group.sourceUuids],
    filePaths: uniqueRendererFilePaths(group.filePaths)
  }))
}

export const buildSavedFilterBpmFixTrackSources = (songs: ISongInfo[]): BpmFixTrackSource[] => {
  const result: BpmFixTrackSource[] = []
  for (const song of songs) {
    const filePath = String(song.filePath || '').trim()
    const songListUUID = String(song.savedFilterSourceUuid || '').trim()
    const songListPath = songListUUID ? libraryUtils.findDirPathByUuid(songListUUID) || '' : ''
    if (!filePath || !songListUUID || !songListPath) continue
    result.push({ filePath, songListUUID, songListPath })
  }
  return result
}

export const buildSavedFilterSongListPathMap = (
  songs: ISongInfo[],
  normalizePath: (value: string | undefined | null) => string
): Record<string, string> => {
  const map: Record<string, string> = {}
  for (const song of songs) {
    const key = normalizePath(song.filePath)
    if (!key || map[key]) continue
    const sourceUuid = String(song.savedFilterSourceUuid || '').trim()
    const songListPath = sourceUuid ? libraryUtils.findDirPathByUuid(sourceUuid) || '' : ''
    if (songListPath) map[key] = songListPath
  }
  return map
}

export const groupSavedFilterPathsForIcloudExport = (
  songs: ISongInfo[]
): Array<{ localPlaylistUuid: string; paths: string[] }> =>
  groupSavedFilterSongsBySourceUuid(songs)
    .map(({ sourceUuid, songs: grouped }) => ({
      localPlaylistUuid: sourceUuid,
      paths: uniqueRendererFilePaths(grouped.map((song) => song.filePath).filter(Boolean))
    }))
    .filter((group) => group.paths.length > 0)
