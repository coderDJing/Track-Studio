import type {
  IBatchRenameTrackInput,
  IMenu,
  IMetadataAutoFillSummary,
  ISongInfo
} from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import {
  isDjSavedFilterLibrary,
  type SavedFilterLibrary,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import { arrangeLibraryMenu } from '@renderer/components/libraryMenuLayout'
import confirm from '@renderer/components/confirmDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { externalDjWriteMenuKind } from '@shared/externalLibrary'
import { openRekordboxDesktopPlaylistForSelectedTracks } from '@renderer/utils/rekordboxDesktopPlaylist'
import { openExternalLibraryPlaylistForSelectedTracks } from '@renderer/utils/externalLibraryPlaylist'
import { openRekordboxXmlExportForSelectedTracks } from '@renderer/utils/rekordboxXmlExport'
import { appendOrderedTracksToMixtape } from '@renderer/utils/mixtapePlaylistAppend'
import { invokeMetadataAutoFill } from '@renderer/utils/metadataAutoFill'
import { explainAcoustIdLookupBlock } from '@renderer/utils/acoustid'
import { analyzeFingerprintsForPaths } from '@renderer/utils/fingerprintActions'
import { startAudioConvertFromFiles } from '@renderer/utils/audioConvertActions'
import {
  collectMissingAnalysisFilesFromSongs,
  promptAndQueueManualKeyAnalysisBatch
} from '@renderer/utils/manualKeyAnalysis'
import { promptAndStartTrackReanalysis } from '@renderer/utils/trackReanalysis'
import { uniqueFilePaths } from '@renderer/components/libraryItem/libraryContextMenuHelpers'
import {
  buildSavedFilterSongListPathMap,
  collectSavedFilterSourceUuids
} from '../songsArea/composables/savedFilterContextActions'
import {
  exportLocalSavedFilterToFolder,
  loadLocalSavedFilterMatchedTracks
} from '../songsArea/composables/exportSavedFilter'

export const buildSavedFilterContextMenuArr = (sourceLibrary: SavedFilterLibrary): IMenu[][] => {
  if (isDjSavedFilterLibrary(sourceLibrary)) {
    return arrangeLibraryMenu(
      [
        [{ menuName: 'playlist.showInLeftPane' }, { menuName: 'playlist.showInRightPane' }],
        [{ menuName: 'savedFilters.edit' }, { menuName: 'savedFilters.duplicate' }],
        [{ menuName: 'savedFilters.remove' }]
      ],
      'playlist'
    )
  }

  if (sourceLibrary === 'MixtapeLibrary') {
    return arrangeLibraryMenu(
      [
        [{ menuName: 'playlist.showInLeftPane' }, { menuName: 'playlist.showInRightPane' }],
        [{ menuName: 'savedFilters.edit' }, { menuName: 'savedFilters.duplicate' }],
        [{ menuName: 'savedFilters.exportToFolder' }],
        [{ menuName: 'similarTracks.menu' }],
        [{ menuName: 'playlist.calculateSetDuration' }],
        [{ menuName: 'savedFilters.remove' }]
      ],
      'playlist'
    )
  }

  const isCoreLibrary = sourceLibrary === 'FilterLibrary' || sourceLibrary === 'CuratedLibrary'
  return arrangeLibraryMenu(
    [
      [{ menuName: 'playlist.showInLeftPane' }, { menuName: 'playlist.showInRightPane' }],
      [{ menuName: 'savedFilters.edit' }, { menuName: 'savedFilters.duplicate' }],
      [
        { menuName: 'savedFilters.exportToFolder' },
        { menuName: 'rekordboxDesktop.menuCreatePlaylistFromPlaylist' },
        { menuName: 'library.writeToSeratoPlaylist' },
        { menuName: 'library.writeToTraktorPlaylist' },
        { menuName: 'library.writeToEngineDjPlaylist' },
        { menuName: 'rekordboxXmlExport.menuExportPlaylist' }
      ],
      [{ menuName: 'similarTracks.menu' }],
      [{ menuName: 'metadata.autoFillMenu' }, { menuName: 'playlist.batchRename' }],
      ...(isCoreLibrary ? [[{ menuName: 'fingerprints.analyzeAndAdd' as const }]] : []),
      [{ menuName: 'tracks.convertFormat' }, { menuName: 'tracks.convertNonMp3ToMp3' }],
      [{ menuName: 'tracks.analyzeMissingTracks' }, { menuName: 'tracks.reanalyzePlaylist' }],
      [{ menuName: 'playlist.calculateSetDuration' }],
      [{ menuName: 'library.addToMixtape' }],
      [{ menuName: 'savedFilters.remove' }]
    ],
    'playlist'
  )
}

const getErrorMessage = (error: unknown) =>
  error instanceof Error && error.message.trim() ? error.message : t('common.unknownError')

const confirmTaskBusy = async () => {
  await confirm({
    title: t('dialog.hint'),
    content: [t('import.waitForTask')],
    confirmShow: false
  })
}

const filterExistingLocalTracks = (tracks: ISongInfo[]) =>
  tracks.filter((song) => !song.fileMissing && !isNeteaseStreamSong(song) && Boolean(song.filePath))

const notifyRemovedTracksForSavedFilter = (
  entryId: string,
  tracks: ISongInfo[],
  removedPaths?: string[],
  removedSetItemIds?: string[]
) => {
  const affectedUuids = collectSavedFilterSourceUuids(tracks)
  if (removedSetItemIds?.length) {
    emitter.emit('songsRemoved', { listUUID: entryId, itemIds: removedSetItemIds })
    if (affectedUuids.length) {
      emitter.emit('playlistContentChanged', { uuids: affectedUuids })
      emitter.emit('setList/itemsChanged', { uuids: affectedUuids })
    }
    return
  }
  if (removedPaths?.length) {
    emitter.emit('songsRemoved', { listUUID: entryId, paths: removedPaths })
    if (affectedUuids.length) {
      emitter.emit('playlistContentChanged', { uuids: affectedUuids })
    }
  }
}

export const runLocalSavedFilterMenuAction = async (
  menuName: IMenu['menuName'],
  entry: SavedSongFilter,
  runtime: ReturnType<typeof useRuntimeStore>
): Promise<boolean> => {
  const normalizePath = (value: string | undefined | null) =>
    normalizeFilePathForComparison(
      value,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )

  if (menuName === 'savedFilters.exportToFolder') {
    await exportLocalSavedFilterToFolder(entry, runtime)
    return true
  }

  if (
    menuName === 'rekordboxDesktop.menuCreatePlaylistFromPlaylist' ||
    menuName === 'library.writeToSeratoPlaylist' ||
    menuName === 'library.writeToTraktorPlaylist' ||
    menuName === 'library.writeToEngineDjPlaylist'
  ) {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    runtime.isProgressing = true
    try {
      const tracks = filterExistingLocalTracks(
        await loadLocalSavedFilterMatchedTracks(entry, runtime)
      )
      if (!tracks.length) {
        await confirm({
          title: t('dialog.hint'),
          content: [t('savedFilters.exportEmpty')],
          confirmShow: false
        })
        return true
      }
      const kind = externalDjWriteMenuKind(menuName)
      const isCoreLibrary =
        entry.sourceLibrary === 'FilterLibrary' || entry.sourceLibrary === 'CuratedLibrary'
      const songListPathByFilePath = isCoreLibrary
        ? buildSavedFilterSongListPathMap(tracks, normalizePath)
        : undefined
      const summary = !kind
        ? await openRekordboxDesktopPlaylistForSelectedTracks({
            tracks,
            songListUUID: entry.id,
            playlistName: entry.name,
            ...(songListPathByFilePath ? { deletePayload: { songListPathByFilePath } } : {})
          })
        : await openExternalLibraryPlaylistForSelectedTracks({
            tracks,
            kind,
            playlistName: entry.name,
            ...(songListPathByFilePath ? { localSource: { songListPathByFilePath } } : {})
          })
      notifyRemovedTracksForSavedFilter(
        entry.id,
        tracks,
        summary?.removedSourceFilePaths,
        summary?.removedSetItemIds
      )
    } finally {
      runtime.isProgressing = false
    }
    return true
  }

  if (menuName === 'rekordboxXmlExport.menuExportPlaylist') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    if (
      entry.sourceLibrary !== 'FilterLibrary' &&
      entry.sourceLibrary !== 'CuratedLibrary' &&
      entry.sourceLibrary !== 'SetLibrary'
    ) {
      return true
    }
    runtime.isProgressing = true
    try {
      const tracks = filterExistingLocalTracks(
        await loadLocalSavedFilterMatchedTracks(entry, runtime)
      )
      if (!tracks.length) {
        await confirm({
          title: t('dialog.hint'),
          content: [t('savedFilters.exportEmpty')],
          confirmShow: false
        })
        return true
      }
      const summary = await openRekordboxXmlExportForSelectedTracks({
        tracks,
        sourceLibraryName: entry.sourceLibrary,
        songListUUID: entry.id,
        playlistName: entry.name
      })
      if (summary?.removedSetItemIds?.length) {
        notifyRemovedTracksForSavedFilter(entry.id, tracks, undefined, summary.removedSetItemIds)
      } else if (summary && summary.mode === 'move' && summary.sourceFilePaths.length > 0) {
        notifyRemovedTracksForSavedFilter(entry.id, tracks, summary.sourceFilePaths)
      }
    } finally {
      runtime.isProgressing = false
    }
    return true
  }

  if (menuName === 'library.addToMixtape') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    const tracks = filterExistingLocalTracks(
      await loadLocalSavedFilterMatchedTracks(entry, runtime)
    )
    if (!tracks.length) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('savedFilters.exportEmpty')],
        confirmShow: false
      })
      return true
    }
    const entries = tracks.map((song) => {
      const originPlaylistUuid = String(song.savedFilterSourceUuid || '').trim()
      return {
        song,
        originPlaylistUuid,
        originPathSnapshot: originPlaylistUuid
          ? libraryUtils.buildDisplayPathByUuid(originPlaylistUuid)
          : entry.name
      }
    })
    await appendOrderedTracksToMixtape({ entries })
    return true
  }

  if (menuName === 'playlist.calculateSetDuration') {
    const tracks = await loadLocalSavedFilterMatchedTracks(entry, runtime)
    const { default: openSetDurationDialog } =
      await import('@renderer/components/setDurationDialog')
    await openSetDurationDialog(tracks)
    return true
  }

  if (menuName === 'similarTracks.menu') {
    const tracks = (await loadLocalSavedFilterMatchedTracks(entry, runtime)).filter(
      (song) => !song.fileMissing && Boolean(song.filePath)
    )
    if (!tracks.length) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('similarTracks.batchNoSeeds')],
        confirmShow: false
      })
      return true
    }
    const { default: openBatchSimilarTracksDialog } =
      await import('@renderer/components/batchSimilarTracksDialog')
    await openBatchSimilarTracksDialog(tracks)
    return true
  }

  if (menuName === 'metadata.autoFillMenu') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    const tracks = filterExistingLocalTracks(
      await loadLocalSavedFilterMatchedTracks(entry, runtime)
    )
    const files = uniqueFilePaths(tracks.map((song) => song.filePath))
    if (!files.length) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('metadata.autoFillNoEligible')],
        confirmShow: false
      })
      return true
    }
    const lookupBlock = await explainAcoustIdLookupBlock()
    if (lookupBlock) {
      await confirm({
        title: t('metadata.autoFillFingerprintHintTitle'),
        content: lookupBlock,
        confirmShow: false
      })
    }
    runtime.isProgressing = true
    let summary: IMetadataAutoFillSummary | null = null
    let hadError = false
    try {
      summary = await invokeMetadataAutoFill(files)
    } catch (error: unknown) {
      hadError = true
      await confirm({
        title: t('common.error'),
        content: [getErrorMessage(error)],
        confirmShow: false
      })
    } finally {
      runtime.isProgressing = false
    }
    if (!summary) {
      if (!hadError) {
        await confirm({
          title: t('dialog.hint'),
          content: [t('metadata.autoFillNoEligible')],
          confirmShow: false
        })
      }
      return true
    }
    const { default: openAutoSummary } =
      await import('@renderer/components/autoMetadataSummaryDialog')
    await openAutoSummary(summary)
    const updates =
      summary.items
        ?.filter((item) => item.status === 'applied' && item.updatedSongInfo)
        .map((item) => ({
          song: item.updatedSongInfo,
          oldFilePath: item.oldFilePath
        })) || []
    if (updates.length) {
      try {
        emitter.emit('metadataBatchUpdated', { updates })
      } catch {}
    }
    const refreshUuids = collectSavedFilterSourceUuids(tracks)
    if (refreshUuids.length) {
      try {
        emitter.emit('playlistContentChanged', { uuids: refreshUuids })
      } catch {}
    }
    return true
  }

  if (menuName === 'playlist.batchRename') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    const matched = filterExistingLocalTracks(
      await loadLocalSavedFilterMatchedTracks(entry, runtime)
    )
    const tracks: IBatchRenameTrackInput[] = matched.map((song, order) => ({
      order,
      songListUUID: String(song.savedFilterSourceUuid || entry.id),
      filePath: song.filePath,
      fileName: song.fileName || '',
      title: song.title,
      artist: song.artist,
      album: song.album,
      genre: song.genre,
      label: song.label,
      duration: song.duration,
      key: song.key,
      bpm: song.bpm
    }))
    if (!tracks.length) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('batchRename.noEligibleTracks')],
        confirmShow: false
      })
      return true
    }
    const { default: openPlaylistBatchRenameDialog } =
      await import('@renderer/components/playlistBatchRename')
    await openPlaylistBatchRenameDialog({
      title: t('batchRename.dialogTitle'),
      songLists: [],
      tracks
    })
    return true
  }

  if (menuName === 'fingerprints.analyzeAndAdd') {
    const tracks = filterExistingLocalTracks(
      await loadLocalSavedFilterMatchedTracks(entry, runtime)
    )
    const files = uniqueFilePaths(tracks.map((song) => song.filePath))
    if (!files.length) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('fingerprints.noEligibleTracks')],
        confirmShow: false
      })
      return true
    }
    await analyzeFingerprintsForPaths(files, { origin: 'playlist' })
    return true
  }

  if (menuName === 'tracks.convertFormat' || menuName === 'tracks.convertNonMp3ToMp3') {
    try {
      const tracks = filterExistingLocalTracks(
        await loadLocalSavedFilterMatchedTracks(entry, runtime)
      )
      const files = uniqueFilePaths(tracks.map((song) => song.filePath))
      const songListUUIDs = collectSavedFilterSourceUuids(tracks)
      const result = await startAudioConvertFromFiles({
        files,
        allowedSourceExts: runtime.setting.audioExt,
        songListUUIDs,
        ...(menuName === 'tracks.convertNonMp3ToMp3'
          ? {
              presetTargetFormat: 'mp3',
              lockTargetFormat: true,
              excludeSameFormatAsTarget: true,
              skipExistingTargetCopies: true
            }
          : {})
      })
      if (menuName === 'tracks.convertNonMp3ToMp3' && result.status === 'no-files') {
        await confirm({
          title: t('dialog.hint'),
          content: [t('convert.noNonMp3Files')],
          confirmShow: false
        })
      }
    } catch {}
    return true
  }

  if (menuName === 'tracks.analyzeMissingTracks') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    const tracks = filterExistingLocalTracks(
      await loadLocalSavedFilterMatchedTracks(entry, runtime)
    )
    const files = uniqueFilePaths(
      collectMissingAnalysisFilesFromSongs(
        tracks,
        runtime.analysisRuntime.available === true,
        new Set(),
        { includeSongStructure: true }
      )
    )
    if (!files.length) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('tracks.noMissingAnalysisTracks')],
        confirmShow: false
      })
      return true
    }
    await promptAndQueueManualKeyAnalysisBatch(files, 'tracks.analyzingMissingTracks')
    return true
  }

  if (menuName === 'tracks.reanalyzePlaylist') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    const tracks = filterExistingLocalTracks(
      await loadLocalSavedFilterMatchedTracks(entry, runtime)
    )
    const files = uniqueFilePaths(tracks.map((song) => song.filePath))
    if (!files.length) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('metadata.autoFillNoEligible')],
        confirmShow: false
      })
      return true
    }
    const result = await promptAndStartTrackReanalysis(files, tracks)
    if (result?.canceled) return true
    const refreshUuids = collectSavedFilterSourceUuids(tracks)
    if (refreshUuids.length) {
      try {
        emitter.emit('playlistContentChanged', { uuids: refreshUuids })
      } catch {}
    }
    return true
  }

  return false
}
