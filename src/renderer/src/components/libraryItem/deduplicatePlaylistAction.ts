import confirm from '@renderer/components/confirmDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import { t } from '@renderer/utils/translate'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { collectSetListUuids, collectSongListUuids } from './libraryContextMenuHelpers'

type PlaylistDedupSummary = {
  removedFilePaths?: string[]
  fingerprintMode?: 'pcm' | 'file'
  analyzeFailedCount?: number
  scannedCount?: number
}

type SetDedupSummary = {
  removedItemIds?: string[]
  fingerprintMode?: 'pcm' | 'file'
  analyzeFailedCount?: number
  scannedCount?: number
}

type LibraryItemEmitter = {
  emit: (event: string, payload?: unknown) => void
}

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return String(error ?? '')
}

export async function runPlaylistFingerprintDeduplicateAction(options: {
  isSetList: boolean
  operateUuids: string[]
  runtime: ReturnType<typeof useRuntimeStore>
  emitter: LibraryItemEmitter
  confirmTaskBusy: () => Promise<void>
}): Promise<void> {
  const { isSetList, operateUuids, runtime, emitter, confirmTaskBusy } = options
  if (runtime.isProgressing) {
    await confirmTaskBusy()
    return
  }

  const targetUuids = isSetList
    ? collectSetListUuids(operateUuids)
    : collectSongListUuids(operateUuids)
  if (!targetUuids.length) return

  const confirmResult = await confirm({
    confirmText: t('playlist.fingerprintDeduplicate'),
    title: t('playlist.deduplicateConfirmTitle'),
    content: [t(isSetList ? 'playlist.setDeduplicateConfirm' : 'playlist.deduplicateConfirm')]
  })
  if (confirmResult !== 'confirm') {
    return
  }

  runtime.isProgressing = true
  const normalizePath = (p: string | undefined | null) =>
    normalizeFilePathForComparison(
      p,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )

  try {
    let totalRemoved = 0
    let totalScanned = 0
    let totalAnalyzeFailed = 0
    let fingerprintMode: string | undefined

    if (isSetList) {
      for (const uuid of targetUuids) {
        const progressId = `set_dedup_${Date.now()}_${uuid}`
        const summary = (await window.electron.ipcRenderer.invoke(
          'setList:deduplicate-by-fingerprint',
          {
            playlistUuid: uuid,
            progressId
          }
        )) as SetDedupSummary
        const removedItemIds: string[] = Array.isArray(summary?.removedItemIds)
          ? summary.removedItemIds.filter((id): id is string => typeof id === 'string' && !!id)
          : []
        if (removedItemIds.length > 0) {
          if (
            runtime.playingData.playingSongListUUID === uuid &&
            runtime.playingData.playingSong?.setItemId &&
            removedItemIds.includes(runtime.playingData.playingSong.setItemId)
          ) {
            runtime.playingData.playingSongListUUID = ''
            runtime.playingData.playingSongListData = []
            runtime.playingData.playingSong = null
          }
          emitter.emit('songsRemoved', { listUUID: uuid, itemIds: removedItemIds })
        }
        try {
          emitter.emit('playlistContentChanged', { uuids: [uuid] })
        } catch {}
        totalRemoved += removedItemIds.length
        totalScanned += summary?.scannedCount || 0
        totalAnalyzeFailed += summary?.analyzeFailedCount || 0
        if (summary?.fingerprintMode) {
          fingerprintMode = summary.fingerprintMode
        }
      }
    } else {
      for (const uuid of targetUuids) {
        const songListPath = libraryUtils.findDirPathByUuid(uuid)
        const progressId = `playlist_dedup_${Date.now()}_${uuid}`
        const summary = (await window.electron.ipcRenderer.invoke(
          'deduplicateSongListByFingerprint',
          {
            songListPath,
            progressId
          }
        )) as PlaylistDedupSummary
        const removedRaw: string[] = Array.isArray(summary?.removedFilePaths)
          ? summary.removedFilePaths.filter(Boolean)
          : []
        const removedNormalized = removedRaw.map((p) => normalizePath(p)).filter(Boolean)
        if (removedNormalized.length > 0) {
          emitter.emit('songsRemoved', { listUUID: uuid, paths: removedNormalized })
        }
        try {
          emitter.emit('playlistContentChanged', { uuids: [uuid] })
        } catch {}
        totalRemoved += removedRaw.length
        totalScanned += summary?.scannedCount || 0
        totalAnalyzeFailed += summary?.analyzeFailedCount || 0
        if (summary?.fingerprintMode) {
          fingerprintMode = summary.fingerprintMode
        }
      }
    }

    const modeLabel =
      fingerprintMode === 'file' ? t('fingerprints.modeFile') : t('fingerprints.modePCM')
    const feedbackLines = [
      t(isSetList ? 'playlist.setDeduplicateRemovedCount' : 'playlist.deduplicateRemovedCount', {
        n: totalRemoved
      }),
      t('playlist.deduplicateModeUsed', { mode: modeLabel })
    ]
    if (totalAnalyzeFailed) {
      feedbackLines.push(t('import.analysisFailedCount', { count: totalAnalyzeFailed }))
    }
    if (totalScanned) {
      feedbackLines.unshift(t('playlist.deduplicateScannedCount', { n: totalScanned }))
    }
    await confirm({
      title: t('playlist.deduplicateFinished'),
      content: feedbackLines,
      confirmShow: false
    })
  } catch (error: unknown) {
    await confirm({
      title: t('common.error'),
      content: [getErrorMessage(error)],
      confirmShow: false
    })
  } finally {
    runtime.isProgressing = false
  }
}
