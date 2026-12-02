import { selectBrowserSong } from './songListPlaybackSelection'
import { selectIcloudSiblingLibrary } from '@renderer/pages/modules/librarySelectArea/useIcloudLibraryRail'
import { shallowRef } from 'vue'
import {
  detachAuditionQueue,
  followsAuditionOrder,
  retainQueueOrigin
} from './playbackQueueSnapshot'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'
import emitter from '@renderer/utils/mitt'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import {
  rendererFilePathKey as normalizePath,
  sameRendererFilePath
} from '@renderer/utils/filePathComparison'

type ScanStatus = { processed: number; total: number; failed: string[]; pending: boolean }
export const externalScanStatus = shallowRef<ScanStatus | null>(null)

type ExternalOpenGuard = () => boolean | Promise<boolean>
let editGuard: ExternalOpenGuard | undefined

export const registerExternalOpenEditGuard = (guard: ExternalOpenGuard) => {
  editGuard = guard
  return () => {
    if (editGuard === guard) editGuard = undefined
  }
}

let auditionRevision = 0
let session = 0
let queued: Promise<unknown> = Promise.resolve()

const sameAuditionOrder = (queue: ISongInfo[], audition: ISongInfo[]) =>
  queue === audition ||
  (queue.length === audition.length &&
    queue.every((song, index) => sameRendererFilePath(song.filePath, audition[index].filePath)))

const followsAudition = (queue: ISongInfo[], audition: ISongInfo[]) =>
  followsAuditionOrder(queue, sameAuditionOrder(queue, audition))

// A complete audition follows its scan while deck loading is asynchronous.
// Filtered, reordered and previous auditions keep their own playback order.
export function captureExternalPlaybackQueue(queue: ISongInfo[]) {
  const runtime = useRuntimeStore()
  const revision = auditionRevision
  const follows = followsAudition(queue, runtime.externalPlaylist.songs)
  return () => {
    if (revision !== auditionRevision) detachAuditionQueue(queue)
    return follows && revision === auditionRevision ? runtime.externalPlaylist.songs : queue
  }
}

const focusExternalPlaylist = () => {
  const runtime = useRuntimeStore()
  if (runtime.libraryAreaSelected !== 'ExternalPlaylist') {
    runtime.externalPlaylist.lastLibrarySelection = runtime.libraryAreaSelected
  }
  selectIcloudSiblingLibrary(runtime, 'ExternalPlaylist')
}

const publishSongs = (
  mode: 'replace' | 'append' | 'remove',
  songs: ISongInfo[],
  changed: ISongInfo[]
) => {
  const runtime = useRuntimeStore()
  const changedKeys = new Set(changed.map((song) => normalizePath(song.filePath)))
  const previousAudition = runtime.externalPlaylist.songs
  const playing = runtime.playingData
  const decks = runtime.horizontalBrowseDecks
  const handoff = runtime.mainWindowPlaybackHandoff

  const updateQueue = (queue: ISongInfo[]) => {
    if (mode === 'replace') {
      detachAuditionQueue(queue)
      return queue
    }
    const follows = followsAudition(queue, previousAudition)
    if (mode === 'append') return follows ? retainQueueOrigin(queue, [...queue, ...changed]) : queue
    const remaining = queue.filter((item) => !changedKeys.has(normalizePath(item.filePath)))
    if (remaining.length === queue.length) return queue
    return retainQueueOrigin(queue, remaining)
  }

  if (songs !== previousAudition) runtime.externalPlaylist.songs = songs
  if (mode === 'replace') {
    detachAuditionQueue(previousAudition)
    auditionRevision++
    focusExternalPlaylist()
  }
  if (handoff?.songListUUID === EXTERNAL_PLAYLIST_UUID) {
    if (mode === 'remove' && changedKeys.has(normalizePath(handoff.song.filePath))) {
      runtime.mainWindowPlaybackHandoff = null
    } else {
      const next = updateQueue(handoff.songListData)
      if (next !== handoff.songListData) handoff.songListData = next
    }
  }
  if (playing.playingSongListUUID === EXTERNAL_PLAYLIST_UUID) {
    const previous = playing.playingSongListData
    const next = updateQueue(previous)
    if (next !== previous) playing.playingSongListData = next
    if (
      mode === 'remove' &&
      playing.playingSong &&
      changedKeys.has(normalizePath(playing.playingSong.filePath))
    ) {
      const index = previous.findIndex((item) =>
        sameRendererFilePath(item.filePath, playing.playingSong?.filePath)
      )
      playing.playingSong =
        previous
          .slice(index + 1)
          .find((item) => !changedKeys.has(normalizePath(item.filePath)) && !item.fileMissing) ??
        [...playing.playingSongListData].reverse().find((item) => !item.fileMissing) ??
        null
    }
  }
  for (const deck of ['top', 'bottom'] as const) {
    if (decks?.[`${deck}SongListUUID`] !== EXTERNAL_PLAYLIST_UUID) continue
    const key = `${deck}SongListData` as const
    const next = updateQueue(decks[key])
    if (next !== decks[key]) decks[key] = next
  }
  emitter.emit('external-playlist/refresh', { mode, changed })
}

export const removeExternalPlaylistSongs = (paths: string[]) => {
  const runtime = useRuntimeStore()
  const keys = new Set(paths.map((path) => normalizePath(path)))
  const current = runtime.externalPlaylist.songs
  const sources = [current]
  const { playingData, horizontalBrowseDecks: decks, mainWindowPlaybackHandoff: handoff } = runtime
  if (handoff?.songListUUID === EXTERNAL_PLAYLIST_UUID)
    sources.push(handoff.songListData, [handoff.song])
  if (playingData.playingSongListUUID === EXTERNAL_PLAYLIST_UUID) {
    sources.push(playingData.playingSongListData)
    if (playingData.playingSong) sources.push([playingData.playingSong])
  }
  for (const deck of ['top', 'bottom'] as const) {
    if (decks?.[`${deck}SongListUUID`] === EXTERNAL_PLAYLIST_UUID) {
      sources.push(decks[`${deck}SongListData`])
      const song = decks[`${deck}Song`]
      if (song) sources.push([song])
    }
  }
  const removed: ISongInfo[] = []
  const found = new Set<string>()
  for (const source of sources) {
    for (const song of source) {
      const key = normalizePath(song.filePath)
      if (keys.has(key) && !found.has(key)) {
        removed.push(song)
        found.add(key)
      }
    }
  }
  if (!removed.length) return false
  const remaining = current.filter((song) => !keys.has(normalizePath(song.filePath)))
  const auditionChanged = current.length !== remaining.length
  if (auditionChanged && !remaining.length && !externalScanStatus.value?.pending) {
    externalScanStatus.value = null
  }
  publishSongs('remove', auditionChanged ? remaining : current, removed)
  return true
}

const scanPaths = async (
  rawPaths: string[],
  request: number,
  replace: boolean,
  onFirst?: (songs: ISongInfo[]) => void
): Promise<ISongInfo[]> => {
  if (request !== session) return []
  const runtime = useRuntimeStore()
  const seen = new Set(
    replace ? [] : runtime.externalPlaylist.songs.map((song) => normalizePath(song.filePath))
  )
  const paths = rawPaths
    .map((path) => path.replace(/^"+|"+$/g, ''))
    .filter((path) => {
      const key = normalizePath(path)
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
  if (!paths.length) return []
  const added: ISongInfo[] = []
  const failed: string[] = []
  let offset = 0
  const maxBatchSize = 64
  let batchSize = replace ? 1 : maxBatchSize
  while (offset < paths.length) {
    externalScanStatus.value = { processed: offset, total: paths.length, failed, pending: true }
    const first = replace && !added.length
    const chunk = paths.slice(offset, offset + batchSize)
    let scanned: ISongInfo[] = []
    try {
      const result = await window.electron.ipcRenderer.invoke('externalPlaylist:scan', chunk)
      if (Array.isArray(result?.scanData)) scanned = result.scanData
    } catch (error) {
      console.error('[externalPlaylist] scan failed', error)
    }
    if (request !== session) return []
    const byPath = new Map(scanned.map((song) => [normalizePath(song.filePath), song]))
    const batch: ISongInfo[] = []
    for (const path of chunk) {
      const song = byPath.get(normalizePath(path))
      if (song) batch.push(song)
      else failed.push(path)
    }
    if (first && batch.length && editGuard) {
      const allowed = await editGuard()
      if (request !== session) return []
      if (!allowed) {
        externalScanStatus.value = null
        return []
      }
    }
    if (batch.length) {
      added.push(...batch)
      publishSongs(
        first ? 'replace' : 'append',
        first ? batch : [...runtime.externalPlaylist.songs, ...batch],
        batch
      )
      if (first) onFirst?.(batch)
    }
    offset += chunk.length
    batchSize = added.length ? maxBatchSize : Math.min(batchSize * 2, maxBatchSize)
  }
  externalScanStatus.value = failed.length
    ? { processed: offset, total: paths.length, failed, pending: false }
    : null
  return added
}

export const replaceExternalPlaylistFromPaths = (
  paths: string[],
  onFirst?: (songs: ISongInfo[]) => void
) => {
  externalScanStatus.value = null
  const request = ++session
  const work = scanPaths(paths, request, true, onFirst).finally(() => {
    if (request === session && externalScanStatus.value?.pending) externalScanStatus.value = null
  })
  queued = work.catch(() => {})
  return work
}

export const appendExternalPlaylistFromPaths = (paths: string[]) => {
  const request = session
  const work = queued.then(() => scanPaths(paths, request, false))
  queued = work.catch(() => {})
  return work
}

export const handleExternalOpenPlay = (payload: { songs?: ISongInfo[]; startIndex?: number }) => {
  const runtime = useRuntimeStore()
  try {
    emitter.emit('waveform-preview:stop', { reason: 'switch' })
  } catch {}
  const queue = Array.isArray(payload?.songs)
    ? payload.songs.filter((item) => item && typeof item.filePath === 'string')
    : []
  if (!queue.length) return
  const normalizedQueue = queue.map((song) => ({ ...song }))
  const startIndexRaw =
    typeof payload?.startIndex === 'number' && Number.isFinite(payload.startIndex)
      ? Math.trunc(payload.startIndex)
      : 0
  const startIndex = Math.min(Math.max(startIndexRaw, 0), normalizedQueue.length - 1)
  runtime.activeMenuUUID = ''
  selectBrowserSong(runtime, EXTERNAL_PLAYLIST_UUID, normalizedQueue, normalizedQueue[startIndex])
}
