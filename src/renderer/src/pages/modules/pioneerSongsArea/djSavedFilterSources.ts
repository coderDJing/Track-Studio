import {
  resolveSavedFilterTargets,
  type SavedFilterScope,
  type SavedFilterScopeOption,
  type UsbSavedFilterSource
} from '@renderer/stores/savedSongFilters'
import { isPlayablePlaylistNode } from '@renderer/composables/rekordboxDesktop/useRekordboxTreeUtils'
import { getPlaylistNodeDisplayName } from '@renderer/composables/rekordboxDesktop/playlistNodeDisplayName'
import {
  EXTERNAL_COLLECTION_PLAYLIST_ID,
  REKORDBOX_COLLECTION_PLAYLIST_ID
} from '@shared/djLibraryCollection'
import type { ExternalLibraryKind } from '@shared/externalLibrary'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import {
  getCachedRekordboxPlaylistTracks,
  setCachedRekordboxPlaylistTracks
} from '@renderer/utils/rekordboxLibraryCache'
import type { IPioneerPlaylistTrack, IPioneerPlaylistTreeNode, ISongInfo } from 'src/types/globals'
import { readDesktopSourceRevision } from '../librarySelectArea/loadRekordboxSourceTreeForMenu'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import { patchSongInfoRuntime } from './usePioneerPlaylistTracks'

type SourcePlaylist = { id: number; label: string }
type TracksResult = {
  sourceKey?: string
  sourceRootPath?: string
  drivePath?: string
  libraryType?: string
  tracks?: IPioneerPlaylistTrack[]
}

export function getDjSavedFilterOptions(tree: IPioneerPlaylistTreeNode[]) {
  const options: SavedFilterScopeOption[] = []
  const visit = (
    nodes: IPioneerPlaylistTreeNode[],
    parentLabels: string[],
    ancestorUuids: string[]
  ) => {
    for (const node of nodes) {
      if (node.isAllTracks || node.isHistory || (!node.isFolder && !isPlayablePlaylistNode(node)))
        continue
      const uuid = String(node.id)
      const name = getPlaylistNodeDisplayName(node)
      const segments = [...parentLabels, name]
      options.push({
        uuid,
        name,
        label: segments.join(' / '),
        kind: node.isFolder ? 'folder' : 'playlist',
        ancestorUuids
      })
      if (node.isFolder && node.children?.length)
        visit(node.children, segments, [...ancestorUuids, uuid])
    }
  }
  visit(tree, [], [])
  return options
}

export function resolveDjSavedFilterSources(
  scope: SavedFilterScope,
  options: SavedFilterScopeOption[],
  collectionLabel: string,
  externalKind?: ExternalLibraryKind | null,
  usb?: UsbSavedFilterSource
): { sources: SourcePlaylist[]; missing: number } {
  if (scope.scope === 'library' && usb) {
    return {
      sources: options
        .filter(({ kind }) => kind === 'playlist')
        .map(({ uuid, label }) => ({ id: Number(uuid), label })),
      missing: 0
    }
  }
  if (scope.scope === 'library') {
    return {
      sources: [
        {
          id: externalKind ? EXTERNAL_COLLECTION_PLAYLIST_ID : REKORDBOX_COLLECTION_PLAYLIST_ID,
          label: collectionLabel
        }
      ],
      missing: 0
    }
  }
  const { folders, playlists, missing } = resolveSavedFilterTargets(scope.targets, options)
  const sources = options.flatMap(({ uuid, kind, label, ancestorUuids }) =>
    kind === 'playlist' && (playlists.has(uuid) || ancestorUuids.some((id) => folders.has(id)))
      ? [{ id: Number(uuid), label }]
      : []
  )
  return { sources, missing: missing.length }
}

export async function readDjSourceRevision(
  externalKind: ExternalLibraryKind | null,
  rootPath: string,
  usb?: UsbSavedFilterSource
) {
  if (usb) {
    const result = (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('usb', 'source-revision'),
      rootPath,
      usb.libraryType,
      usb.uuid
    )) as { revision?: string }
    return result?.revision || ''
  }
  if (!externalKind) return await readDesktopSourceRevision()
  const result = (await window.electron.ipcRenderer.invoke('external-library:source-revision', {
    kind: externalKind,
    path: rootPath
  })) as { revision?: string }
  return String(result?.revision || '')
}

export async function readSavedUsbTrackRuntime(
  rootPath: string,
  usb: UsbSavedFilterSource,
  selected: ISongInfo[],
  originals: IPioneerPlaylistTrack[]
) {
  const byKey = new Map(selected.map((song) => [song.mixtapeItemId, song]))
  const sourceTracks = originals.filter((track) =>
    sameRendererFilePath(byKey.get(track.rowKey)?.filePath, track.filePath)
  )
  if (!sourceTracks.length) return selected.map((song) => ({ ...song, fileMissing: true }))
  const response = (await window.electron.ipcRenderer.invoke(
    buildRekordboxSourceChannel('usb', 'attach-playlist-tracks-runtime'),
    rootPath,
    toIpcCloneablePayload(sourceTracks),
    undefined,
    usb.uuid
  )) as TracksResult
  if (!Array.isArray(response?.tracks)) throw new Error('Pioneer USB tracks are unavailable')
  const runtimeByKey = new Map(response.tracks.map((track) => [track.rowKey, track]))
  return selected.map((song) => {
    const track = runtimeByKey.get(song.mixtapeItemId || '')
    return track
      ? { ...patchSongInfoRuntime(song, track), fileMissing: Boolean(track.fileMissing) }
      : { ...song, fileMissing: true }
  })
}

export async function resolveDjPlaybackSong(
  song: ISongInfo,
  usb?: { rootPath: string; source: UsbSavedFilterSource; tracks: IPioneerPlaylistTrack[] }
) {
  if (usb) {
    const [resolved] = await readSavedUsbTrackRuntime(usb.rootPath, usb.source, [song], usb.tracks)
    return resolved
  }
  const exists =
    song.filePath && (await window.electron.ipcRenderer.invoke('check-path-exists', song.filePath))
  return { ...song, fileMissing: !exists }
}

export async function loadDjSavedFilterTracks(
  sources: SourcePlaylist[],
  source: {
    key: string
    rootPath: string
    cacheKey: string
    revision: string
    externalKind?: ExternalLibraryKind | null
    usb?: UsbSavedFilterSource
    bypassCache?: boolean
  },
  isCurrent: () => boolean
) {
  const results: IPioneerPlaylistTrack[][] = []
  let nextIndex = 0
  const load = async () => {
    while (isCurrent() && nextIndex < sources.length) {
      const index = nextIndex++
      const { id } = sources[index]
      if (!source.bypassCache) {
        const cache = getCachedRekordboxPlaylistTracks(source.cacheKey, id)
        if (cache?.revision === source.revision) {
          results[index] = cache.tracks
          continue
        }
      }
      const response = (
        source.externalKind
          ? await window.electron.ipcRenderer.invoke('external-library:load-playlist-tracks', {
              kind: source.externalKind,
              path: source.rootPath,
              playlistId: id
            })
          : source.usb
            ? await window.electron.ipcRenderer.invoke(
                buildRekordboxSourceChannel('usb', 'load-playlist-tracks-meta'),
                source.rootPath,
                id,
                source.usb.libraryType,
                source.usb.uuid
              )
            : await window.electron.ipcRenderer.invoke(
                buildRekordboxSourceChannel('desktop', 'load-playlist-tracks-meta'),
                id
              )
      ) as TracksResult
      if (!isCurrent()) return
      if (
        !Array.isArray(response?.tracks) ||
        (source.usb &&
          (response.libraryType !== source.usb.libraryType ||
            !sameRendererFilePath(response.drivePath, source.rootPath))) ||
        (!source.usb &&
          !source.externalKind &&
          (response.sourceKey !== source.key ||
            !sameRendererFilePath(response.sourceRootPath, source.rootPath)))
      )
        throw new Error('DJ library playlist source changed')
      results[index] = response.tracks
      setCachedRekordboxPlaylistTracks(source.cacheKey, id, response.tracks, source.revision)
    }
  }
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(3, sources.length) }, load)
  )
  const error = workers.find((worker) => worker.status === 'rejected')
  if (error) throw error.reason
  return results.flat()
}
