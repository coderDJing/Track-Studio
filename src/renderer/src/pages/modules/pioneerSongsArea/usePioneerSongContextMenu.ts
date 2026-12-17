import { addAnalysisLockMenu } from '@renderer/utils/analysisLockActions'
import type { ComputedRef, Ref } from 'vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import exportDialog from '@renderer/components/exportDialog'
import { exportTracksToFolder, showFolderExportSummary } from '@renderer/utils/folderExport'
import confirm from '@renderer/components/confirmDialog'
import { analyzeFingerprintsForPaths } from '@renderer/utils/fingerprintActions'
import { openRekordboxDesktopPlaylistForSelectedTracks } from '@renderer/utils/rekordboxDesktopPlaylist'
import { openExternalLibraryPlaylistForSelectedTracks } from '@renderer/utils/externalLibraryPlaylist'
import {
  createMusicSearchMenuItems,
  getMusicSearchOpenFailedMessageKey,
  openMusicSearch,
  resolveMusicSearchMenuAction
} from '@renderer/utils/musicSearch'
import { t } from '@renderer/utils/translate'
import {
  hasAnyDjFrkbOverlay,
  isReadOnlyRekordboxDesktopSource,
  restoreUsbNativeAnalysisForSongs,
  startTrackReanalysisWithDjSources
} from '@renderer/utils/djFrkbAnalysis'
import {
  canWriteFrkbAnalysisToUsb,
  resolveDjFrkbWriteBackMenuLabelKey,
  writeFrkbAnalysisToUsb
} from '@renderer/utils/djFrkbAnalysisWriteBack'
import { detectAudioQualityForFile } from '@renderer/utils/audioQualityActions'
import {
  applyTrackAttributesEdit,
  createTrackAttributesContextMenuGroup,
  isEditablePioneerRekordboxUsbSong,
  resolveTrackAttributeContextMenuPatch
} from '@renderer/utils/trackAttributesEdit'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IMenu, ISongInfo } from '../../../../../types/globals'
import type { PioneerTransferTarget } from './usePioneerTrackCopyDialog'

type ExistingOperationTracksResult = {
  updatedTracks: ISongInfo[]
  missingTracks: ISongInfo[]
  existingTracks: ISongInfo[]
}

type UsePioneerSongContextMenuParams = {
  runtime: ReturnType<typeof useRuntimeStore>
  selectedRowKeys: Ref<string[]>
  playlistMutationPending: Ref<boolean>
  canRemoveTracksFromDesktopPlaylist: ComputedRef<boolean>
  canEditUsbPlaylist: ComputedRef<boolean>
  selectedSourceCacheKey: ComputedRef<string>
  removeUsbTracks: (songs: ISongInfo[]) => Promise<void>
  deleteUsbTracks: (songs: ISongInfo[]) => Promise<void>
  currentPlaybackListKey: ComputedRef<string>
  cancelPendingRepeatSingleClickDeselect: () => void
  resolveSelectedTracks: (fallback?: ISongInfo) => ISongInfo[]
  resolveExistingOperationTracks: (tracks: ISongInfo[]) => Promise<ExistingOperationTracksResult>
  showFileMissingHint: (missingTracks: ISongInfo[]) => Promise<void>
  openCopyTargetDialog: (libraryName: PioneerTransferTarget, tracks?: ISongInfo[]) => void
  removeTracksFromDesktopPlaylist: (selectedTracks: ISongInfo[], enabled: boolean) => Promise<void>
  readOnlyHistory?: ComputedRef<boolean>
}

const buildPioneerSongMenuGroups = (
  canRemoveTracksFromDesktopPlaylist: boolean,
  canEditUsbPlaylist: boolean,
  canEditTrackAttributes: boolean,
  showCalculateSetDuration: boolean,
  canReanalyze: boolean,
  writeFrkbAnalysisLabelKey: string,
  canRestoreUsbNative: boolean
): IMenu[][] => {
  const groups: IMenu[][] = []
  if (canEditUsbPlaylist) {
    groups.push([{ menuName: 'rekordboxDesktop.removeTracksFromPlaylistAction' }])
    groups.push([{ menuName: 'common.delete' }])
  }
  if (canRemoveTracksFromDesktopPlaylist) {
    groups.push([{ menuName: 'rekordboxDesktop.removeTracksFromPlaylistAction' }])
  }
  groups.push([{ menuName: 'tracks.exportTracksCopyOnly' }])
  groups.push([
    { menuName: 'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks' },
    { menuName: 'library.writeToSeratoPlaylist' },
    { menuName: 'library.writeToTraktorPlaylist' },
    { menuName: 'library.writeToEngineDjPlaylist' }
  ])
  groups.push([
    { menuName: 'library.copyToFilter' },
    { menuName: 'library.copyToCurated' },
    { menuName: 'library.addToSet' },
    { menuName: 'library.viewSetLocations' },
    { menuName: 'library.addToMixtapeByCopy' }
  ])
  groups.push([{ menuName: 'tracks.showInFileExplorer' }])
  groups.push(createMusicSearchMenuItems())
  groups.push([{ menuName: 'similarTracks.menu' }])
  if (canEditTrackAttributes) {
    groups.push(createTrackAttributesContextMenuGroup())
  }
  groups.push([{ menuName: 'fingerprints.analyzeAndAdd' }])
  // U 盘曲目的 FRKB 分析随盘保存在 .frkb/analysis/，写回 U 盘演出库是独立操作；Rekordbox 本机库保持只读不分析。
  if (canReanalyze) {
    groups.push([
      { menuName: 'tracks.clearTrackCache' },
      ...(writeFrkbAnalysisLabelKey
        ? [
            {
              menuName: 'tracks.writeFrkbAnalysisToDevice' as const,
              labelKey: writeFrkbAnalysisLabelKey
            }
          ]
        : []),
      ...(canRestoreUsbNative ? [{ menuName: 'tracks.restoreUsbNativeAnalysis' as const }] : [])
    ])
  }
  groups.push([{ menuName: 'tracks.detectAudioQuality' }])
  groups.push([{ menuName: 'stemSeparation.menu' }])
  if (showCalculateSetDuration) {
    groups.push([{ menuName: 'playlist.calculateSetDuration' }])
  }
  return groups
}

export const usePioneerSongContextMenu = (params: UsePioneerSongContextMenuParams) => {
  const confirmTaskBusy = async () => {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
  }

  const resolveTracksSafely = async (tracks: ISongInfo[]) => {
    try {
      return await params.resolveExistingOperationTracks(tracks)
    } catch (error) {
      console.error('[pioneer-song-context-menu] resolveExistingOperationTracks failed', error)
      const message =
        error instanceof Error && error.message.trim() ? error.message : t('common.unknownError')
      await confirm({
        title: t('common.error'),
        content: [message],
        confirmShow: false
      })
      return null
    }
  }

  const handleSongContextMenu = async (event: MouseEvent, song: ISongInfo) => {
    params.cancelPendingRepeatSingleClickDeselect()
    if (params.playlistMutationPending.value) return
    const key = song.mixtapeItemId || song.filePath
    if (!key) return
    if (!params.selectedRowKeys.value.includes(key)) {
      params.selectedRowKeys.value = [key]
    }
    const menuSourceKey = params.selectedSourceCacheKey.value
    const menuPlaylistKey = params.currentPlaybackListKey.value
    const isStaleContext = () =>
      params.playlistMutationPending.value ||
      menuSourceKey !== params.selectedSourceCacheKey.value ||
      menuPlaylistKey !== params.currentPlaybackListKey.value
    const selectedTracksForSetDuration = params.resolveSelectedTracks(song)

    const menuArr: IMenu[][] = params.readOnlyHistory?.value
      ? [[{ menuName: 'tracks.showInFileExplorer' }], createMusicSearchMenuItems()]
      : buildPioneerSongMenuGroups(
          params.canRemoveTracksFromDesktopPlaylist.value,
          params.canEditUsbPlaylist.value,
          selectedTracksForSetDuration.some(isEditablePioneerRekordboxUsbSong),
          selectedTracksForSetDuration.length > 1,
          !selectedTracksForSetDuration.some((item) => isReadOnlyRekordboxDesktopSource(item)),
          selectedTracksForSetDuration.some(canWriteFrkbAnalysisToUsb)
            ? resolveDjFrkbWriteBackMenuLabelKey(selectedTracksForSetDuration)
            : '',
          selectedTracksForSetDuration.some(hasAnyDjFrkbOverlay)
        )
    const handleLock = addAnalysisLockMenu(
      menuArr,
      selectedTracksForSetDuration.filter((song) => !song.fileMissing).map((song) => song.filePath)
    )
    const result = await rightClickMenu({ menuArr, clickEvent: event })
    if (result === 'cancel') return
    if (isStaleContext()) return

    if (await handleLock(result.menuName)) return
    if (result.menuName === 'library.viewSetLocations') {
      const resolved = await resolveTracksSafely([song])
      if (!resolved || isStaleContext()) return
      const { default: showSetTrackLocations } =
        await import('@renderer/components/setTrackLocationsDialog')
      showSetTrackLocations(resolved.updatedTracks[0] || song)
      return
    }

    if (result.menuName === 'playlist.calculateSetDuration') {
      const { default: openSetDurationDialog } =
        await import('@renderer/components/setDurationDialog')
      await openSetDurationDialog(selectedTracksForSetDuration)
      return
    }

    const musicSearchAction = resolveMusicSearchMenuAction(result.menuName, song)
    if (musicSearchAction) {
      const messageKey = musicSearchAction.query
        ? (await openMusicSearch(musicSearchAction.provider, musicSearchAction.query))
          ? ''
          : getMusicSearchOpenFailedMessageKey(musicSearchAction.provider)
        : musicSearchAction.emptyMessageKey
      if (messageKey) {
        await confirm({
          title: t('dialog.hint'),
          content: [t(messageKey)],
          confirmShow: false
        })
      }
      return
    }

    const selectedTracks = params.resolveSelectedTracks(song)
    if (!selectedTracks.length) return
    const trackAttributePatch = resolveTrackAttributeContextMenuPatch(result.menuName)
    if (trackAttributePatch) {
      await applyTrackAttributesEdit(selectedTracks, trackAttributePatch)
      return
    }
    if (
      params.canEditUsbPlaylist.value &&
      result.menuName === 'rekordboxDesktop.removeTracksFromPlaylistAction'
    ) {
      await params.removeUsbTracks(selectedTracks)
      return
    }
    if (params.canEditUsbPlaylist.value && result.menuName === 'common.delete') {
      await params.deleteUsbTracks(selectedTracks)
      return
    }

    const resolvedTracks = await resolveTracksSafely(selectedTracks)
    if (!resolvedTracks || isStaleContext()) return
    const { updatedTracks, missingTracks, existingTracks } = resolvedTracks
    const showSelectedMissingHint = async () => params.showFileMissingHint(missingTracks)

    switch (result.menuName) {
      case 'rekordboxDesktop.removeTracksFromPlaylistAction':
        await params.removeTracksFromDesktopPlaylist(
          updatedTracks,
          params.canRemoveTracksFromDesktopPlaylist.value
        )
        return
      case 'library.copyToCurated':
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        params.openCopyTargetDialog('CuratedLibrary', existingTracks)
        return
      case 'library.copyToFilter':
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        params.openCopyTargetDialog('FilterLibrary', existingTracks)
        return
      case 'library.addToSet':
      case 'library.addToMixtapeByCopy':
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        params.openCopyTargetDialog(
          result.menuName === 'library.addToSet' ? 'SetLibrary' : 'MixtapeLibrary',
          existingTracks
        )
        return
      case 'fingerprints.analyzeAndAdd':
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        await analyzeFingerprintsForPaths(
          existingTracks.map((item) => item.filePath),
          {
            origin: 'selection'
          }
        )
        return
      case 'stemSeparation.menu': {
        const { default: openLibraryStemSeparationDialog } =
          await import('@renderer/components/libraryStemSeparationDialog')
        await openLibraryStemSeparationDialog({
          filePath: song.filePath,
          songTitle: song.title
        })
        return
      }
      case 'tracks.detectAudioQuality': {
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        const target = existingTracks[0]
        await detectAudioQualityForFile({
          filePath: target.filePath,
          songTitle: target.title
        })
        return
      }
      case 'tracks.clearTrackCache':
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        await startTrackReanalysisWithDjSources(existingTracks)
        return
      case 'tracks.writeFrkbAnalysisToDevice':
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        await writeFrkbAnalysisToUsb(existingTracks)
        return
      case 'tracks.restoreUsbNativeAnalysis':
        await restoreUsbNativeAnalysisForSongs(selectedTracks)
        return
      case 'similarTracks.menu': {
        const { default: openBatchSimilarTracksDialog } =
          await import('@renderer/components/batchSimilarTracksDialog')
        await openBatchSimilarTracksDialog(existingTracks.length ? existingTracks : [song])
        return
      }
      case 'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks':
      case 'library.writeToSeratoPlaylist':
      case 'library.writeToEngineDjPlaylist':
      case 'library.writeToTraktorPlaylist':
        if (params.runtime.isProgressing) {
          await confirmTaskBusy()
          return
        }
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        params.runtime.isProgressing = true
        try {
          if (
            result.menuName === 'library.writeToSeratoPlaylist' ||
            result.menuName === 'library.writeToEngineDjPlaylist' ||
            result.menuName === 'library.writeToTraktorPlaylist'
          ) {
            await openExternalLibraryPlaylistForSelectedTracks({
              tracks: existingTracks,
              kind:
                result.menuName === 'library.writeToEngineDjPlaylist'
                  ? 'engineDj'
                  : result.menuName === 'library.writeToTraktorPlaylist'
                    ? 'traktor'
                    : 'serato'
            })
          } else {
            await openRekordboxDesktopPlaylistForSelectedTracks({
              tracks: existingTracks,
              songListUUID: menuPlaylistKey,
              forceKeepSourceTracks: true
            })
          }
        } finally {
          params.runtime.isProgressing = false
        }
        return
      case 'tracks.exportTracksCopyOnly': {
        if (params.runtime.isProgressing) {
          await confirmTaskBusy()
          return
        }
        if (!existingTracks.length) {
          await showSelectedMissingHint()
          return
        }
        const exportResult = await exportDialog({
          title: 'tracks.title',
          forceCopyOnly: true
        })
        if (exportResult === 'cancel') return
        if (params.runtime.isProgressing) {
          await confirmTaskBusy()
          return
        }
        let exportSummary: Awaited<ReturnType<typeof exportTracksToFolder>>
        params.runtime.isProgressing = true
        try {
          exportSummary = await exportTracksToFolder(
            exportResult.folderPathVal,
            false,
            existingTracks
          )
        } finally {
          params.runtime.isProgressing = false
        }
        await showFolderExportSummary(exportSummary)
        return
      }
      case 'tracks.showInFileExplorer':
        if (updatedTracks[0]?.fileMissing) {
          await showSelectedMissingHint()
        } else {
          window.electron.ipcRenderer.send('show-item-in-folder', updatedTracks[0]?.filePath)
        }
        return
    }
  }

  return {
    handleSongContextMenu
  }
}
