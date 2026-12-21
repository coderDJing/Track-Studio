import { chooseSetCueSongs } from './setCueSelection'
import { toIpcCloneablePayload } from './ipcCloneablePayload'
import { ref, shallowRef } from 'vue'
import libraryUtils from './libraryUtils'
import selectSongList from '@renderer/components/selectSongListDialog'
import type { LibraryTransferTarget } from './libraryTransfer'
import type { PlaylistImportDestination } from '@renderer/components/streamingPlaylistImportDialog'
import { appendDownloadedFilesToMixtape } from './mixtapePlaylistAppend'
import {
  isQqOnlineTrackPath,
  isQqPlaybackUrl,
  qqOnlineTrackPath,
  type QqDownloadFailure,
  type QqDownloadIssue,
  type QqSetAppendResult,
  type QqTrack
} from '@shared/qqMusic'
import type { ISongInfo } from 'src/types/globals'
import { t } from './translate'
import emitter from './mitt'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { NeteaseImportResult } from 'src/main/netease/import'

export function duration(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}
export function qqTrackRowPath(id: string, track: QqTrack): string {
  return track.localFilePath || qqOnlineTrackPath(id, track.mid)
}

function localBitrate(track: QqTrack) {
  if (track.localAudio?.bitrate) return track.localAudio.bitrate
  if (track.localBytes && track.localBytes > 0 && track.seconds > 0)
    return Math.round((track.localBytes * 8) / (track.seconds * 1000))
  return undefined
}

function localFileFields(filePath: string) {
  const fileName = filePath.split(/[/\\]/).pop() || filePath
  const fileFormat = fileName.match(/\.([^.]+)$/)?.[1].toUpperCase() || ''
  return { filePath, fileName, fileFormat, container: fileFormat || undefined }
}

export function queueRow(id: string, track: QqTrack): ISongInfo {
  const displayName =
    track.artist && track.title ? `${track.artist} - ${track.title}` : track.title || track.mid
  const file = track.localFilePath ? localFileFields(track.localFilePath) : undefined
  return {
    ...track.localAnalysis,
    qqMusicOrigin: {
      id,
      mid: track.mid,
      albumMid: track.albumMid,
      title: track.title,
      canDownload: track.canDownload,
      downloaded: track.downloaded
    },
    filePath: qqTrackRowPath(id, track),
    fileName: id === 'downloaded' && file ? file.fileName : displayName,
    fileFormat: file?.fileFormat || track.localAudio?.format.toUpperCase() || '',
    cover: null,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: duration(track.seconds),
    genre: undefined,
    label: undefined,
    bitrate: localBitrate(track),
    container: file?.container,
    playlistTrackNumber: track.playlistTrackNumber,
    waveformPreviewListRoot: track.waveformListRoot
  }
}
export function readLocalQqTrack(mid: string): Promise<QqTrack | null> {
  return window.electron.ipcRenderer.invoke('qqmusic:local-track', mid)
}
export async function prepareQqTrack(song: ISongInfo): Promise<ISongInfo> {
  const origin = song.qqMusicOrigin
  if (!origin) throw new Error(t('qqMusic.unavailable'))
  const result = await window.electron.ipcRenderer.invoke('qqmusic:play', origin.id, origin.mid)
  return {
    ...song,
    filePath: result.url,
    title: result.preview ? t('qqMusic.previewTitle', { title: origin.title }) : origin.title
  }
}

export const qqActiveDownloads = ref(new Map<string, number>())
export function beginQqDownloads(mids: string[]) {
  const downloads = qqActiveDownloads.value
  const ids = new Set(mids)
  for (const mid of ids) downloads.set(mid, (downloads.get(mid) || 0) + 1)
  return () => {
    for (const mid of ids) {
      const remaining = (downloads.get(mid) || 1) - 1
      if (remaining) downloads.set(mid, remaining)
      else downloads.delete(mid)
    }
  }
}

export async function resolveQqDeckTrack(
  song: ISongInfo
): Promise<{ song: ISongInfo } | { issue: QqDownloadIssue } | null> {
  const origin = song.qqMusicOrigin
  if (!origin || (!isQqOnlineTrackPath(song.filePath) && !isQqPlaybackUrl(song.filePath))) {
    return { song }
  }
  const { id, mid } = origin
  const owner = qqLastView.owner
  const endDownloads = beginQqDownloads([mid])
  try {
    const result: {
      items: { track: QqTrack; filePath: string }[]
      failures: QqDownloadFailure[]
    } = await window.electron.ipcRenderer.invoke('qqmusic:localize', id, [mid])
    if (owner !== qqLastView.owner) return null
    const local = result.items[0]
    if (!local) {
      const issue = result.failures[0]?.issue || 'failed'
      qqDownloadIssues.value.set(mid, issue)
      return { issue }
    }
    qqDownloadIssues.value.delete(mid)
    emitter.emit('qqmusic/downloadedChanged')
    return {
      song: {
        ...song,
        ...localFileFields(local.filePath),
        bitrate: localBitrate(local.track),
        title: origin.title,
        qqMusicOrigin: { ...origin, downloaded: true }
      }
    }
  } catch {
    if (owner !== qqLastView.owner) return null
    qqDownloadIssues.value.set(mid, 'failed')
    return { issue: 'failed' }
  } finally {
    endDownloads()
  }
}

export type QqTrackImportOutcome = {
  canceled: boolean
  succeededMids: string[]
  succeededCount: number
}

export async function importQqTracks(
  playlistId: string,
  mids: string[],
  target: LibraryTransferTarget,
  targetUuid?: string,
  editable = false,
  source?: { songs: ISongInfo[]; cuesChosen?: boolean }
): Promise<QqTrackImportOutcome> {
  const owner = qqLastView.owner
  const [{ default: chooseTarget }, { default: confirm }] = await Promise.all([
    import('@renderer/components/neteaseCopyToLibraryDialog'),
    import('@renderer/components/confirmDialog')
  ])
  if (!mids.length || owner !== qqLastView.owner) {
    return { canceled: true, succeededMids: [], succeededCount: 0 }
  }
  if (target === 'MixtapeLibrary' || target === 'SetLibrary') {
    const destination = targetUuid
      ? { uuid: targetUuid }
      : await selectSongList({ libraryName: target, actionMode: 'copy' })
    if (destination === 'cancel' || owner !== qqLastView.owner) {
      return { canceled: true, succeededMids: [], succeededCount: 0 }
    }
    if (target === 'SetLibrary') {
      const songsByMid = new Map(source?.songs.map((song) => [song.qqMusicOrigin?.mid, song]))
      const rows = mids
        .map((mid) => songsByMid.get(mid))
        .filter((song): song is ISongInfo => !!song)
      const chosen = source?.cuesChosen ? rows : await chooseSetCueSongs(rows)
      if (!chosen || owner !== qqLastView.owner)
        return { canceled: true, succeededMids: [], succeededCount: 0 }
      const cues = chosen
        .filter((song) => song.hotCues?.length || song.memoryCues?.length)
        .map((song) => ({
          mid: song.qqMusicOrigin!.mid,
          hotCues: song.hotCues,
          memoryCues: song.memoryCues
        }))
      const result: QqSetAppendResult = await window.electron.ipcRenderer.invoke(
        'qqmusic:append-set',
        destination.uuid,
        playlistId,
        mids,
        ...(cues.length ? [toIpcCloneablePayload(cues)] : [])
      )
      if (owner !== qqLastView.owner) {
        return { canceled: true, succeededMids: [], succeededCount: 0 }
      }
      if (result.missing) {
        await confirm({
          title: t('library.addToSet'),
          content: [
            t('qqMusic.setSelectionChanged', { added: result.added, missing: result.missing })
          ],
          confirmShow: false
        })
      } else if (result.added) {
        emitter.emit('songsArea/clipboardHint', { message: t('library.addToSet') })
      }
      const addedCount = Math.max(0, Number(result.added || 0))
      const addedMids = Array.isArray(result.addedMids)
        ? result.addedMids
        : addedCount >= mids.length
          ? [...mids]
          : []
      return {
        canceled: false,
        succeededMids: addedMids,
        succeededCount: addedCount
      }
    }
    const { items, errors, localizedMids } = await localizeQqTracks(playlistId, mids)
    if (items.length) {
      await appendDownloadedFilesToMixtape({
        playlistId: destination.uuid,
        originPathSnapshot: t('qqMusic.name'),
        vaultErrorKey: 'qqMusic.vaultFailed',
        entries: items.map((song) => ({ filePath: song.filePath, song }))
      })
    }
    if (errors.length)
      await confirm({ title: t('qqMusic.import'), content: errors.slice(0, 3), confirmShow: false })
    return {
      canceled: false,
      succeededMids: localizedMids,
      succeededCount: items.length
    }
  }
  const result = targetUuid
    ? {
        songListPath: libraryUtils.findDirPathByUuid(targetUuid),
        songListUuid: targetUuid,
        isPushSongFingerprintLibrary: false,
        deduplicateMode: 'library' as const
      }
    : await chooseTarget({
        libraryName: target,
        source: 'qqmusic',
        canRemoveFromPlaylist: editable
      })
  if (!result?.songListPath || owner !== qqLastView.owner) {
    return { canceled: true, succeededMids: [], succeededCount: 0 }
  }
  const summary = await copyQqTracksToLibrary(playlistId, mids, {
    ...result,
    songListPath: result.songListPath
  })
  if (!summary) return { canceled: true, succeededMids: [], succeededCount: 0 }
  const succeededMids = [
    ...new Set([...(summary.importedSongIds || []), ...(summary.skippedDuplicateSongIds || [])])
  ]
  const succeededCount = Math.max(
    0,
    Number(summary.imported || 0) + Number(summary.skippedDuplicate || 0)
  )
  return {
    canceled: false,
    succeededMids,
    succeededCount
  }
}

export async function copyQqTracksToLibrary(
  playlistId: string,
  mids: string[],
  result: PlaylistImportDestination & { removeFromPlaylist?: boolean }
): Promise<NeteaseImportResult | null> {
  const owner = qqLastView.owner
  const { default: confirm } = await import('@renderer/components/confirmDialog')
  if (owner !== qqLastView.owner) return null
  const runtime = useRuntimeStore()
  runtime.isProgressing = true
  try {
    const summary: NeteaseImportResult = await window.electron.ipcRenderer.invoke(
      'qqmusic:import',
      {
        playlistId,
        mids,
        songListPath: result.songListPath,
        songListUUID: result.songListUuid,
        pushFingerprintLibrary: result.isPushSongFingerprintLibrary,
        deduplicateMode: result.deduplicateMode
      }
    )
    emitter.emit('playlistContentChanged', { uuids: [result.songListUuid] })
    emitter.emit('qqmusic/downloadedChanged')
    if (owner === qqLastView.owner && result.removeFromPlaylist) {
      const imported = [
        ...new Set([...(summary.importedSongIds || []), ...(summary.skippedDuplicateSongIds || [])])
      ]
      if (imported.length) {
        const { editQqPlaylist, syncQqCatalog } = await import('./qqMusicCatalogView')
        if (owner !== qqLastView.owner) return summary
        try {
          await editQqPlaylist(playlistId, imported)
        } finally {
          await syncQqCatalog()
        }
      }
    }
    await confirm({
      title: t('qqMusic.import'),
      confirmShow: false,
      content: [
        t('qqMusic.result', {
          count: summary.imported,
          duplicates: summary.skippedDuplicate,
          failed: summary.skippedUnavailable + summary.failed
        }),
        ...summary.errorSamples.slice(0, 3)
      ]
    })
    return summary
  } finally {
    runtime.isProgressing = false
  }
}

export async function localizeQqTracks(
  id: string,
  mids: string[],
  sourceRows?: ReadonlyMap<string, ISongInfo>
) {
  const endDownloads = beginQqDownloads(mids)
  const owner = qqLastView.owner
  try {
    const result: {
      items: { track: QqTrack; filePath: string }[]
      errors: string[]
      failures: QqDownloadFailure[]
    } = await window.electron.ipcRenderer.invoke('qqmusic:localize', id, mids)
    if (owner !== qqLastView.owner) return { items: [], errors: [], localizedMids: [] }
    for (const { track } of result.items) qqDownloadIssues.value.delete(track.mid)
    for (const failure of result.failures || [])
      qqDownloadIssues.value.set(failure.mid, failure.issue)
    if (result.items.length) emitter.emit('qqmusic/downloadedChanged')
    return {
      items: result.items.map(({ track, filePath }) => {
        const { qqMusicOrigin, ...song } = sourceRows?.get(track.mid) ?? queueRow(id, track)
        return {
          ...song,
          ...localFileFields(filePath),
          title: track.title,
          bitrate: localBitrate(track) ?? song.bitrate
        }
      }),
      errors: result.errors,
      localizedMids: result.items.map(({ track }) => String(track.mid || '').trim()).filter(Boolean)
    }
  } finally {
    endDownloads()
  }
}
export const qqDropTarget = ref<LibraryTransferTarget | ''>('')
export const qqDeckDrag = shallowRef<{
  song: ISongInfo
  sourceSongListUUID: string
  sourceSongListData: ISongInfo[]
} | null>(null)
export const qqDragMime = 'application/x-frkb-qq-music'
export function isQqTarget(name: string): name is LibraryTransferTarget {
  return ['FilterLibrary', 'CuratedLibrary', 'SetLibrary', 'MixtapeLibrary'].includes(name)
}
export function acceptsQqDrop(name: string, type?: string) {
  return (
    (name === 'SetLibrary' && type === 'setList') ||
    (name === 'MixtapeLibrary' && type === 'mixtapeList') ||
    ((name === 'FilterLibrary' || name === 'CuratedLibrary') && type === 'songList')
  )
}
export async function dropQqSelection(
  event: DragEvent,
  library: string,
  uuid: string,
  type?: string
) {
  if (!isQqTarget(library) || !acceptsQqDrop(library, type)) return
  const raw = event.dataTransfer?.getData(qqDragMime)
  if (!raw) return
  try {
    const { playlistId, mids } = JSON.parse(raw)
    if (
      typeof playlistId !== 'string' ||
      !Array.isArray(mids) ||
      !mids.every((mid) => typeof mid === 'string')
    )
      return
    const drag = qqDeckDrag.value
    await importQqTracks(
      playlistId,
      mids,
      library,
      uuid,
      false,
      drag ? { songs: [...drag.sourceSongListData, drag.song] } : undefined
    )
  } catch (error) {
    const { default: confirm } = await import('@renderer/components/confirmDialog')
    await confirm({ title: t('qqMusic.import'), content: [String(error)], confirmShow: false })
  }
}

export async function exportQqTracks(playlistId: string, mids: string[], folderPath?: string) {
  const owner = qqLastView.owner
  if (!folderPath) {
    const { default: exportDialog } = await import('@renderer/components/exportDialog')
    const result = await exportDialog({ title: 'tracks.exportTracks', forceCopyOnly: true })
    if (result === 'cancel' || owner !== qqLastView.owner) return
    folderPath = result.folderPathVal
  }
  const { items, errors } = await localizeQqTracks(playlistId, mids)
  if (items.length) {
    const { exportTracksToFolder, showFolderExportSummary } = await import('./folderExport')
    await showFolderExportSummary(await exportTracksToFolder(folderPath, false, items))
  }
  if (errors.length) {
    const { default: confirm } = await import('@renderer/components/confirmDialog')
    await confirm({
      title: t('tracks.exportTracks'),
      content: errors.slice(0, 3),
      confirmShow: false
    })
  }
}

export const qqLastView = { owner: '', playlist: '' }
export const qqDownloadIssues = ref(new Map<string, QqDownloadIssue>())
export const qqLibraryRequest = ref<{ action: 'downloaded' | 'sync' | 'logout' | 'login' } | null>(
  null
)
export const qqLibraryImporting = ref(false)
