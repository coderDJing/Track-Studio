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
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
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
  collectSavedFilterSourceUuids,
  groupSavedFilterSongsBySourceUuid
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

const loadMatchedTracksSafely = async (
  entry: SavedSongFilter,
  runtime: ReturnType<typeof useRuntimeStore>,
  options: { filterExisting?: boolean; requireNotProgressing?: boolean } = {}
): Promise<ISongInfo[] | null> => {
  const treeUuid = runtime.libraryTree.uuid
  let loaded: ISongInfo[]
  try {
    loaded = await loadLocalSavedFilterMatchedTracks(entry, runtime)
  } catch (error: unknown) {
    console.error('[savedFilters] load matched tracks failed', error)
    await confirm({
      title: t('common.error'),
      content: [getErrorMessage(error)],
      confirmShow: false
    })
    return null
  }
  if (runtime.libraryTree.uuid !== treeUuid) return null
  if (options.requireNotProgressing && runtime.isProgressing) {
    await confirmTaskBusy()
    return null
  }
  return options.filterExisting ? filterExistingLocalTracks(loaded) : loaded
}

const prunePlayingDataForSavedFilterRemoval = (
  runtime: ReturnType<typeof useRuntimeStore>,
  entryId: string,
  affectedUuids: string[],
  isRemoved: (song: ISongInfo) => boolean
) => {
  const playing = runtime.playingData
  const playingUuid = playing.playingSongListUUID
  if (playingUuid !== entryId && !affectedUuids.includes(playingUuid)) return
  const nextList = playing.playingSongListData.filter((item) => !isRemoved(item))
  if (nextList.length !== playing.playingSongListData.length) {
    playing.playingSongListData = nextList
  }
  if (playing.playingSong && isRemoved(playing.playingSong)) {
    playing.playingSong = null
    if (nextList.length === 0) playing.playingSongListUUID = ''
  }
}

const notifyRemovedTracksForSavedFilter = (
  runtime: ReturnType<typeof useRuntimeStore>,
  entryId: string,
  tracks: ISongInfo[],
  normalizePath: (value: string | undefined | null) => string,
  payload: { removedPaths?: string[]; removedSetItemIds?: string[]; recycled?: boolean }
) => {
  const { removedPaths, removedSetItemIds, recycled } = payload
  if (removedSetItemIds?.length) {
    const idSet = new Set(removedSetItemIds.filter(Boolean))
    if (!idSet.size) return
    const removedTracks = tracks.filter((song) =>
      Boolean(song.setItemId && idSet.has(song.setItemId))
    )
    const affectedUuids = collectSavedFilterSourceUuids(removedTracks)
    prunePlayingDataForSavedFilterRemoval(runtime, entryId, affectedUuids, (song) =>
      Boolean(song.setItemId && idSet.has(song.setItemId))
    )
    emitter.emit('songsRemoved', { listUUID: entryId, itemIds: [...idSet] })
    for (const group of groupSavedFilterSongsBySourceUuid(removedTracks)) {
      const groupItemIds = group.songs
        .map((song) => song.setItemId)
        .filter((id): id is string => typeof id === 'string' && idSet.has(id))
      if (groupItemIds.length) {
        emitter.emit('songsRemoved', { listUUID: group.sourceUuid, itemIds: groupItemIds })
      }
    }
    if (affectedUuids.length) {
      emitter.emit('playlistContentChanged', { uuids: affectedUuids })
      emitter.emit('setList/itemsChanged', { uuids: affectedUuids })
    }
    return
  }
  if (removedPaths?.length) {
    const pathSet = new Set(removedPaths.map((item) => normalizePath(item)).filter(Boolean))
    if (!pathSet.size) return
    const removedTracks = tracks.filter((song) => pathSet.has(normalizePath(song.filePath)))
    const affectedUuids = collectSavedFilterSourceUuids(removedTracks)
    prunePlayingDataForSavedFilterRemoval(runtime, entryId, affectedUuids, (song) =>
      pathSet.has(normalizePath(song.filePath))
    )
    emitter.emit('songsRemoved', { listUUID: entryId, paths: removedPaths })
    const changedUuids = [...new Set([...affectedUuids, ...(recycled ? [RECYCLE_BIN_UUID] : [])])]
    if (changedUuids.length) {
      emitter.emit('playlistContentChanged', { uuids: changedUuids })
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
      const tracks = await loadMatchedTracksSafely(entry, runtime, { filterExisting: true })
      if (!tracks) return true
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
            localSource: songListPathByFilePath
              ? { songListPathByFilePath }
              : entry.sourceLibrary === 'SetLibrary'
                ? {}
                : undefined
          })
      notifyRemovedTracksForSavedFilter(runtime, entry.id, tracks, normalizePath, {
        removedPaths: summary?.removedSourceFilePaths,
        removedSetItemIds: summary?.removedSetItemIds,
        recycled: true
      })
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
      const tracks = await loadMatchedTracksSafely(entry, runtime, { filterExisting: true })
      if (!tracks) return true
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
        notifyRemovedTracksForSavedFilter(runtime, entry.id, tracks, normalizePath, {
          removedSetItemIds: summary.removedSetItemIds
        })
      } else if (summary && summary.mode === 'move' && summary.sourceFilePaths.length > 0) {
        notifyRemovedTracksForSavedFilter(runtime, entry.id, tracks, normalizePath, {
          removedPaths: summary.sourceFilePaths,
          recycled: false
        })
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
    const tracks = await loadMatchedTracksSafely(entry, runtime, {
      filterExisting: true,
      requireNotProgressing: true
    })
    if (!tracks) return true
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
    const tracks = await loadMatchedTracksSafely(entry, runtime)
    if (!tracks) return true
    const { default: openSetDurationDialog } =
      await import('@renderer/components/setDurationDialog')
    await openSetDurationDialog(tracks)
    return true
  }

  if (menuName === 'similarTracks.menu') {
    const loaded = await loadMatchedTracksSafely(entry, runtime)
    if (!loaded) return true
    const tracks = loaded.filter((song) => !song.fileMissing && Boolean(song.filePath))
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
    const tracks = await loadMatchedTracksSafely(entry, runtime, {
      filterExisting: true,
      requireNotProgressing: true
    })
    if (!tracks) return true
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
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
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
      } catch (error: unknown) {
        console.error('[savedFilters] convert format failed', error)
        await confirm({
          title: t('common.error'),
          content: [getErrorMessage(error)],
          confirmShow: false
        })
      }
    }
    const refreshUuids = collectSavedFilterSourceUuids(tracks)
    if (refreshUuids.length) {
      try {
        emitter.emit('playlistContentChanged', { uuids: refreshUuids })
      } catch (error: unknown) {
        console.error('[savedFilters] convert format failed', error)
        await confirm({
          title: t('common.error'),
          content: [getErrorMessage(error)],
          confirmShow: false
        })
      }
    }
    return true
  }

  if (menuName === 'playlist.batchRename') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    const matched = await loadMatchedTracksSafely(entry, runtime, {
      filterExisting: true,
      requireNotProgressing: true
    })
    if (!matched) return true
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
    const tracks = await loadMatchedTracksSafely(entry, runtime, {
      filterExisting: true,
      requireNotProgressing: true
    })
    if (!tracks) return true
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
      const tracks = await loadMatchedTracksSafely(entry, runtime, { filterExisting: true })
      if (!tracks) return true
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
    } catch (error: unknown) {
      console.error('[savedFilters] convert format failed', error)
      await confirm({
        title: t('common.error'),
        content: [getErrorMessage(error)],
        confirmShow: false
      })
    }
    return true
  }

  if (menuName === 'tracks.analyzeMissingTracks') {
    if (runtime.isProgressing) {
      await confirmTaskBusy()
      return true
    }
    const tracks = await loadMatchedTracksSafely(entry, runtime, {
      filterExisting: true,
      requireNotProgressing: true
    })
    if (!tracks) return true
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
    const tracks = await loadMatchedTracksSafely(entry, runtime, {
      filterExisting: true,
      requireNotProgressing: true
    })
    if (!tracks) return true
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
      } catch (error: unknown) {
        console.error('[savedFilters] convert format failed', error)
        await confirm({
          title: t('common.error'),
          content: [getErrorMessage(error)],
          confirmShow: false
        })
      }
    }
    return true
  }

  return false
}
