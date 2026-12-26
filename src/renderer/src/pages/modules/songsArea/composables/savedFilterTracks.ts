import type { ISongInfo } from 'src/types/globals'
import {
  RendererFilePathMap,
  RendererFilePathSet,
  sameRendererFilePath
} from '@renderer/utils/filePathComparison'
import libraryUtils from '@renderer/utils/libraryUtils'
import { reportCaughtError } from '@renderer/utils/reportCaughtError'
import { libraryTreeTrackCountMap } from '@renderer/utils/libraryTreeSort'
import { loadMixtapePlaylistSongs } from '@renderer/components/libraryItem/libraryContextMenuHelpers'
import type { SavedFilterLibrary } from '@renderer/stores/savedSongFilters'

export type SavedFilterSource = { uuid: string; path: string; projectLabel?: string }
export type LoadSavedFilterTracksOptions = {
  allowViewSnapshot?: boolean
  requireVerified?: boolean
}
type SourceResult = { scanData?: ISongInfo[]; songListUUID?: string }

function requireScanData(result: SourceResult | null, uuid: string): ISongInfo[] {
  if (
    !Array.isArray(result?.scanData) ||
    (result.songListUUID !== undefined && result.songListUUID !== uuid)
  )
    throw new Error('Saved filter source did not return its track list')
  return result.scanData
}

async function loadSavedSetSource(uuid: string) {
  return requireScanData(
    await window.electron.ipcRenderer.invoke('setList:load-items', uuid, { requireComplete: true }),
    uuid
  )
}

const isReusableTrack = (song: ISongInfo) =>
  song.filePath && !song.fileMissing && !song.neteasePendingDownload

async function loadLocalSavedFilterSource(
  { uuid, path }: SavedFilterSource,
  isCurrent: () => boolean,
  options?: LoadSavedFilterTracksOptions
) {
  if (options?.allowViewSnapshot) {
    try {
      const knownTrackCount = libraryTreeTrackCountMap[uuid]
      const snapshot = (await window.electron.ipcRenderer.invoke('playlist:fast-open', {
        songListUUID: uuid,
        songListPath: path,
        expectedTrackCount: knownTrackCount,
        requireVerified: options.requireVerified
      })) as { hit?: boolean; items?: ISongInfo[] } | null
      if (!isCurrent()) return []
      const snapshotCountMatches =
        typeof knownTrackCount !== 'number' ||
        (Array.isArray(snapshot?.items) && knownTrackCount === snapshot.items.length)
      if (snapshot?.hit && Array.isArray(snapshot.items) && snapshotCountMatches) {
        return snapshot.items
      }
    } catch (error) {
      if (isCurrent()) reportCaughtError('saved-filter:fast-open', error)
    }
    if (!isCurrent()) return []
  }
  const fast = (await window.electron.ipcRenderer.invoke('song-search:playlist-fast-load', {
    songListUUID: uuid
  })) as { hit?: boolean; items?: ISongInfo[] }
  if (!isCurrent()) return []
  if (fast?.hit && Array.isArray(fast.items)) return fast.items
  return requireScanData(await window.electron.ipcRenderer.invoke('scanSongList', path, uuid), uuid)
}

export async function loadSavedFilterTracks(
  sources: SavedFilterSource[],
  isCurrent: () => boolean,
  sourceLibrary: SavedFilterLibrary,
  options?: LoadSavedFilterTracksOptions
): Promise<ISongInfo[]> {
  const isSet = sourceLibrary === 'SetLibrary'
  const isMixtape = sourceLibrary === 'MixtapeLibrary'
  const results: ISongInfo[][] = new Array(sources.length)
  let index = 0
  const worker = async () => {
    while (isCurrent() && index < sources.length) {
      const slot = index++
      const source = sources[slot]
      const { uuid, path } = source
      const rows = isSet
        ? await loadSavedSetSource(uuid)
        : isMixtape
          ? await loadMixtapePlaylistSongs(uuid, true)
          : await loadLocalSavedFilterSource(source, isCurrent, options)
      if (!isCurrent()) return
      const originalPlaylistPath =
        source.projectLabel ??
        libraryUtils.buildDisplayPathByUuid(uuid, { includeLibraryName: !isSet })
      results[slot] = (rows || [])
        .filter(
          (song) =>
            isReusableTrack(song) &&
            (!isSet || !!song.setItemId) &&
            (!isMixtape || !!song.mixtapeItemId)
        )
        .map((song) => ({
          ...song,
          savedFilterSourceUuid: uuid,
          mixOrder: isMixtape ? undefined : song.mixOrder,
          orderBlockId: undefined,
          waveformPreviewListRoot: isSet || isMixtape ? song.waveformPreviewListRoot : path,
          originalPlaylistPath
        }))
    }
  }
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(3, sources.length) }, worker)
  )
  const failed = workers.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
  if (isSet || isMixtape) return results.flat()
  const unique = new RendererFilePathMap<ISongInfo>()
  for (const songs of results) {
    for (const song of songs || []) {
      if (!unique.has(song.filePath)) unique.set(song.filePath, song)
    }
  }
  return [...unique.values()]
}

export async function verifySavedMixtapeTracks(songs: ISongInfo[]): Promise<ISongInfo[]> {
  const sources = new Map<string, SavedFilterSource>()
  for (const song of songs) {
    const uuid = song.savedFilterSourceUuid
    if (!uuid || !song.mixtapeItemId || !isReusableTrack(song)) return []
    sources.set(uuid, { uuid, path: '', projectLabel: song.originalPlaylistPath || undefined })
  }
  const latest = await loadSavedFilterTracks([...sources.values()], () => true, 'MixtapeLibrary')
  const latestById = new Map(latest.map((song) => [song.mixtapeItemId, song]))
  const verified: ISongInfo[] = []
  for (const song of songs) {
    const current = latestById.get(song.mixtapeItemId)
    if (
      !current ||
      current.savedFilterSourceUuid !== song.savedFilterSourceUuid ||
      !sameRendererFilePath(current.filePath, song.filePath)
    )
      return []
    verified.push(current)
  }
  const present = await readPresentFilePaths(verified.map((song) => song.filePath))
  return verified.every((song) => present.has(song.filePath)) ? verified : []
}

export async function readPresentFilePaths(filePaths: string[]) {
  const paths = [...new RendererFilePathSet(filePaths)]
  const present = new RendererFilePathSet()
  for (let start = 0; start < paths.length; start += 256) {
    const result = (await window.electron.ipcRenderer.invoke(
      'get-file-sizes',
      paths.slice(start, start + 256)
    )) as Array<{ path: string; size: number | null }>
    for (const item of result) {
      if (item.size !== null) present.add(item.path)
    }
  }
  return present
}

export async function verifySavedLocalTracks(songs: ISongInfo[]): Promise<ISongInfo[]> {
  if (!songs.length) return []
  for (const song of songs) {
    if (!song.savedFilterSourceUuid || !isReusableTrack(song)) return []
  }
  const present = await readPresentFilePaths(songs.map((song) => song.filePath))
  return songs.filter((song) => present.has(song.filePath))
}

// The displayed result may have changed since selection. Verify each source on disk before SET writes.
export async function verifySavedFilterTracksForSet(songs: ISongInfo[]): Promise<ISongInfo[]> {
  const setSources = new Set<string>()
  for (const song of songs) {
    if (!song.savedFilterSourceUuid || !isReusableTrack(song)) return []
    if (song.setItemId) setSources.add(song.savedFilterSourceUuid)
  }
  const latest = setSources.size
    ? await loadSavedFilterTracks(
        [...setSources].map((uuid) => ({ uuid, path: '' })),
        () => true,
        'SetLibrary'
      )
    : []
  const latestById = new Map(latest.map((song) => [song.setItemId, song]))
  const present = await readPresentFilePaths(
    songs.filter((song) => !song.setItemId).map((song) => song.filePath)
  )
  const verified: ISongInfo[] = []
  for (const song of songs) {
    if (!song.setItemId) {
      if (!present.has(song.filePath)) return []
      verified.push(song)
      continue
    }
    const current = latestById.get(song.setItemId)
    if (
      !current ||
      current.savedFilterSourceUuid !== song.savedFilterSourceUuid ||
      !sameRendererFilePath(current.filePath, song.filePath)
    )
      return []
    verified.push(current)
  }
  return verified
}
