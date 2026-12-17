import { isExternalDjPlaybackSource } from './externalDjPlaybackSource'
import {
  chooseSourceRetentionMode,
  deleteSourceTracksAfterWrite,
  getDjSourceRecycleMessages,
  type DjSourceRecycleResult,
  type DjWriteSource
} from './djWriteSourceRetention'
import confirm from '@renderer/components/confirmDialog'
import rekordboxDesktopTargetDialog from '@renderer/components/rekordboxDesktopTargetDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { ensureRekordboxDesktopWriteAvailable } from '@renderer/utils/rekordboxDesktopWriteAvailability'
import {
  buildRekordboxSourceCacheKey,
  clearRekordboxSourceCachesByKind,
  setCachedRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import { t } from '@renderer/utils/translate'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import { normalizePlaylistTrackNumber, sortByPlaylistTrackNumber } from '@shared/playlistTrackOrder'
import type { IPioneerPlaylistTreeNode, ISongInfo } from '../../../types/globals'
import type {
  RekordboxDesktopCleanupCopiedTracksRequest,
  RekordboxDesktopPlaylistRequest,
  RekordboxDesktopPlaylistResponse,
  RekordboxDesktopPlaylistSuccessSummary,
  RekordboxDesktopPlaylistTrackInput
} from '@shared/rekordboxDesktopPlaylist'
import {
  copyTracksToStorage,
  ensureRekordboxDesktopStorageDirConfigured
} from '@renderer/utils/rekordboxTrackStorage'

type RekordboxDesktopPlaylistWriteResult = RekordboxDesktopPlaylistSuccessSummary & {
  removedSourceFilePaths?: string[]
  removedSetItemIds?: string[]
}

const pad = (value: number) => String(value).padStart(2, '0')

const buildTimestampLabel = () => {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
    now.getHours()
  )}-${pad(now.getMinutes())}`
}

const buildDefaultSelectedTracksPlaylistName = () =>
  t('rekordboxDesktop.defaultPlaylistName', { time: buildTimestampLabel() })

const buildTrackInput = (song: ISongInfo): RekordboxDesktopPlaylistTrackInput => ({
  filePath: song.filePath,
  displayName: String(song.title || song.fileName || '').trim(),
  playlistTrackNumber: normalizePlaylistTrackNumber(song.playlistTrackNumber),
  artist: typeof song.artist === 'string' ? song.artist : '',
  album: typeof song.album === 'string' ? song.album : '',
  genre: typeof song.genre === 'string' ? song.genre : '',
  label: typeof song.label === 'string' ? song.label : '',
  bitrate: typeof song.bitrate === 'number' ? song.bitrate : undefined,
  duration: typeof song.duration === 'string' ? song.duration : '',
  hotCues: Array.isArray(song.hotCues) ? song.hotCues.map((cue) => ({ ...cue })) : [],
  memoryCues: Array.isArray(song.memoryCues) ? song.memoryCues.map((cue) => ({ ...cue })) : [],
  setItemId: typeof song.setItemId === 'string' ? song.setItemId : undefined
})

const buildJobId = () =>
  `rekordbox-desktop-playlist-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const openTargetDialog = async (params: {
  title: string
  defaultPlaylistName: string
  trackCount?: number
}) => {
  const result = await rekordboxDesktopTargetDialog({
    dialogTitle: params.title,
    defaultPlaylistName: params.defaultPlaylistName,
    trackCount: params.trackCount
  })
  if (result === 'cancel') return null
  return result.target
}

const refreshDesktopTreeAfterSuccess = async (summary: RekordboxDesktopPlaylistSuccessSummary) => {
  clearRekordboxSourceCachesByKind('desktop')
  const runtime = useRuntimeStore()
  let activeSourceKey = ''
  if (runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop') {
    activeSourceKey = runtime.pioneerDeviceLibrary.selectedSourceKey
    try {
      const result = (await window.electron.ipcRenderer.invoke(
        buildRekordboxSourceChannel('desktop', 'load-tree')
      )) as {
        treeNodes?: IPioneerPlaylistTreeNode[]
      }
      if (runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop') {
        const treeNodes = Array.isArray(result?.treeNodes) ? result.treeNodes : []
        const sourceCacheKey = buildRekordboxSourceCacheKey({
          sourceKind: 'desktop',
          sourceKey: runtime.pioneerDeviceLibrary.selectedSourceKey,
          rootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
          libraryType: runtime.pioneerDeviceLibrary.selectedLibraryType || 'masterDb'
        })
        setCachedRekordboxSourceTree(sourceCacheKey, treeNodes, {
          selectedPlaylistId: summary.playlistId
        })
        runtime.pioneerDeviceLibrary.treeNodes = treeNodes
        runtime.pioneerDeviceLibrary.selectedPlaylistId = summary.playlistId
        runtime.pioneerDeviceLibrary.loading = false
      }
    } catch {}
  }

  emitter.emit('rekordbox-desktop:playlist-content-changed', 'desktop::')
  emitter.emit('dj-library:refresh-selected-playlist', {
    sourceKind: 'desktop',
    sourceKey: activeSourceKey || undefined,
    playlistId: summary.playlistId,
    skipSavedFilter: true
  })
}

const showSuccessSummary = async (
  summary: RekordboxDesktopPlaylistSuccessSummary,
  recycleResult?: DjSourceRecycleResult
) => {
  await refreshDesktopTreeAfterSuccess(summary)
  const lines = [
    t('rekordboxDesktop.successPlaylistName', { name: summary.playlistName }),
    t('rekordboxDesktop.successTrackCount', { count: summary.trackCount }),
    t('rekordboxDesktop.successAddedToPlaylist', { count: summary.addedToPlaylistCount }),
    t('rekordboxDesktop.successSkippedDuplicates', { count: summary.skippedDuplicateCount }),
    t('rekordboxDesktop.successAddedToCollection', { count: summary.addedToCollectionCount }),
    t('rekordboxDesktop.successReusedCollection', { count: summary.reusedCollectionCount })
  ]
  for (const warning of summary.tagWarnings ?? []) {
    lines.push(`${warning.track} · ${warning.name} — ${t(`myTags.${warning.issue}`)}`)
  }
  lines.push(...getDjSourceRecycleMessages(recycleResult))
  await confirm({
    title:
      summary.mode === 'append'
        ? t('rekordboxDesktop.appendSuccessTitle')
        : t('rekordboxDesktop.successTitle'),
    content: lines,
    confirmShow: false,
    innerHeight: 0
  })
}

const showFailureSummary = async (params: { errorMessage: string; logPath?: string }) => {
  const lines = [t('rekordboxDesktop.failedReason', { message: params.errorMessage })]
  if (params.logPath) {
    lines.push(t('rekordboxDesktop.failureLogHint', { path: params.logPath }))
  }
  await confirm({
    title: t('rekordboxDesktop.failureTitle'),
    content: lines,
    confirmShow: false,
    innerWidth: 620,
    innerHeight: 0,
    textAlign: 'left',
    canCopyText: Boolean(params.logPath)
  })
}

const collectPlaylistTrackInputs = async (params: {
  songListPath: string
  songListUUID: string
}): Promise<RekordboxDesktopPlaylistTrackInput[]> => {
  const result = (await window.electron.ipcRenderer.invoke(
    'scanSongList',
    params.songListPath,
    params.songListUUID
  )) as {
    scanData?: ISongInfo[]
  } | null
  const scanData = Array.isArray(result?.scanData) ? result.scanData : []
  return sortByPlaylistTrackNumber(scanData).map((item) => buildTrackInput(item))
}

const cleanupCopiedTracks = async (filePaths: string[]) => {
  if (!Array.isArray(filePaths) || filePaths.length === 0) return
  try {
    await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'cleanup-copied-tracks'),
      {
        filePaths
      } satisfies RekordboxDesktopCleanupCopiedTracksRequest
    )
  } catch {}
}

const runCreateRequest = async (
  request: RekordboxDesktopPlaylistRequest,
  options?: { skipWriteAvailabilityCheck?: boolean }
) => {
  if (
    !options?.skipWriteAvailabilityCheck &&
    !(await ensureRekordboxDesktopWriteAvailable('write'))
  ) {
    return null
  }

  try {
    const response = (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'create-playlist'),
      request
    )) as RekordboxDesktopPlaylistResponse
    if (response.ok) {
      return response.summary
    }
    await showFailureSummary(response.summary)
    return null
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error || t('common.unknownError'))
    await showFailureSummary({ errorMessage: message })
    return null
  }
}

let writeActive = false

const runExclusiveWrite = async (
  task: () => Promise<RekordboxDesktopPlaylistWriteResult | null>
): Promise<RekordboxDesktopPlaylistWriteResult | null> => {
  if (writeActive) return null
  writeActive = true
  try {
    return await task()
  } catch (error) {
    console.error('[rekordbox-desktop-playlist] write flow failed', error)
    const message =
      error instanceof Error ? error.message : String(error || t('common.unknownError'))
    await showFailureSummary({ errorMessage: message })
    return null
  } finally {
    writeActive = false
  }
}

export const openRekordboxDesktopPlaylistForSelectedTracks = async (params: {
  tracks: ISongInfo[]
  songListUUID: string
  playlistName?: string
  deletePayload?: DjWriteSource
  forceKeepSourceTracks?: boolean
  prepareTracks?: (tracks: ISongInfo[]) => Promise<ISongInfo[] | null>
}): Promise<RekordboxDesktopPlaylistWriteResult | null> =>
  runExclusiveWrite(async () => {
    if (!Array.isArray(params.tracks) || params.tracks.length === 0) {
      await confirm({
        title: t('rekordboxDesktop.failureTitle'),
        content: [t('rekordboxDesktop.noTracksToImport')],
        confirmShow: false
      })
      return null
    }

    const target = await openTargetDialog({
      title: t('rekordboxDesktop.dialogTitleTracks'),
      defaultPlaylistName:
        String(params.playlistName || '').trim() || buildDefaultSelectedTracksPlaylistName(),
      trackCount: params.tracks.length
    })
    if (!target) return null

    const storageDir = await ensureRekordboxDesktopStorageDirConfigured()
    if (!storageDir) return null

    const keepSourceTracks =
      params.forceKeepSourceTracks ||
      params.tracks.some((track) => isExternalDjPlaybackSource(params.songListUUID, track))
    const retentionChoice = keepSourceTracks
      ? 'enter'
      : await chooseSourceRetentionMode({
          target,
          trackCount: params.tracks.length,
          storageDir
        })
    if (retentionChoice === 'cancel') return null
    const deleteSourceAfterWrite = retentionChoice === 'reset'

    if (!(await ensureRekordboxDesktopWriteAvailable('write'))) return null
    let selectedTracks = params.tracks
    if (params.prepareTracks) {
      const prepared = await params.prepareTracks(params.tracks)
      if (!prepared || prepared.length === 0) return null
      selectedTracks = prepared
    }
    const originalTracks = sortByPlaylistTrackNumber(selectedTracks).map((track) =>
      buildTrackInput(track)
    )
    const copyResponse = await copyTracksToStorage({
      reuseIdenticalAudio: true,
      targetRootDir: storageDir,
      tracks: originalTracks
    })
    if (!copyResponse.ok) {
      await showFailureSummary(copyResponse.summary)
      return null
    }

    const summary = await runCreateRequest(
      {
        jobId: buildJobId(),
        target,
        source: {
          kind: 'selected-tracks',
          songListUUID: params.songListUUID,
          tracks: copyResponse.summary.copiedTracks
        }
      },
      { skipWriteAvailabilityCheck: true }
    )
    if (!summary) {
      await cleanupCopiedTracks(copyResponse.summary.copiedTracks.map((item) => item.filePath))
      return null
    }

    const recycleResult =
      deleteSourceAfterWrite && copyResponse.summary.sourceFilePaths.length
        ? await deleteSourceTracksAfterWrite({
            sourceFilePaths: copyResponse.summary.sourceFilePaths,
            setItems: originalTracks.flatMap((track) =>
              track.setItemId ? [{ itemId: track.setItemId, filePath: track.filePath }] : []
            ),
            deletePayload: params.deletePayload
          })
        : undefined

    await showSuccessSummary(summary, recycleResult)
    return {
      ...summary,
      removedSourceFilePaths: recycleResult?.removedPaths ?? [],
      removedSetItemIds: recycleResult?.removedSetItemIds ?? []
    }
  })

export const openRekordboxDesktopPlaylistForPlaylist = async (params: {
  songListUUID: string
  songListPath: string
  playlistName: string
  deletePayload?: DjWriteSource
}): Promise<RekordboxDesktopPlaylistWriteResult | null> =>
  runExclusiveWrite(async () => {
    const defaultPlaylistName =
      String(params.playlistName || '').trim() || buildDefaultSelectedTracksPlaylistName()
    const target = await openTargetDialog({
      title: t('rekordboxDesktop.dialogTitlePlaylist'),
      defaultPlaylistName
    })
    if (!target) return null

    const storageDir = await ensureRekordboxDesktopStorageDirConfigured()
    if (!storageDir) return null

    const originalTracks = await collectPlaylistTrackInputs({
      songListPath: params.songListPath,
      songListUUID: params.songListUUID
    })
    if (originalTracks.length === 0) {
      await confirm({
        title: t('rekordboxDesktop.failureTitle'),
        content: [t('rekordboxDesktop.noTracksToImport')],
        confirmShow: false
      })
      return null
    }

    const retentionChoice = await chooseSourceRetentionMode({
      target,
      trackCount: originalTracks.length,
      storageDir
    })
    if (retentionChoice === 'cancel') return null
    const deleteSourceAfterWrite = retentionChoice === 'reset'

    if (!(await ensureRekordboxDesktopWriteAvailable('write'))) {
      return null
    }
    const copyResponse = await copyTracksToStorage({
      reuseIdenticalAudio: true,
      targetRootDir: storageDir,
      tracks: originalTracks
    })
    if (!copyResponse.ok) {
      await showFailureSummary(copyResponse.summary)
      return null
    }

    const summary = await runCreateRequest(
      {
        jobId: buildJobId(),
        target,
        source: {
          kind: 'selected-tracks',
          songListUUID: params.songListUUID,
          tracks: copyResponse.summary.copiedTracks
        }
      },
      { skipWriteAvailabilityCheck: true }
    )
    if (!summary) {
      await cleanupCopiedTracks(copyResponse.summary.copiedTracks.map((item) => item.filePath))
      return null
    }

    const recycleResult =
      deleteSourceAfterWrite && copyResponse.summary.sourceFilePaths.length
        ? await deleteSourceTracksAfterWrite({
            sourceFilePaths: copyResponse.summary.sourceFilePaths,
            setItems: originalTracks.flatMap((track) =>
              track.setItemId ? [{ itemId: track.setItemId, filePath: track.filePath }] : []
            ),
            deletePayload: params.deletePayload
          })
        : undefined

    await showSuccessSummary(summary, recycleResult)
    return {
      ...summary,
      removedSourceFilePaths: recycleResult?.removedPaths ?? [],
      removedSetItemIds: recycleResult?.removedSetItemIds ?? []
    }
  })
