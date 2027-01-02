import { openMixtapeTrack } from '@renderer/utils/openMixtapeTrack'
import { analysisFilePath } from '@renderer/utils/analysisLockState'
import { addAnalysisLockMenu } from '@renderer/utils/analysisLockActions'
import { isCloudListActive, isCloudSong } from '@renderer/utils/activeSongListContext'
import {
  refreshIcloudState,
  openIcloudExport,
  openIcloudExportGroups
} from '@renderer/utils/icloudLibrary'
import { RendererFilePathSet } from '@renderer/utils/filePathComparison'

import { Ref, ref } from 'vue'
import { type ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import {
  ISongInfo,
  type IMenu,
  type IMetadataAutoFillSummary
} from '../../../../../../types/globals'
import type { RelatedTrackVersion } from '@shared/trackVersions'
import { t } from '@renderer/utils/translate'
import rightClickMenu from '@renderer/components/rightClickMenu' // Assuming it's a default export or easily callable
import confirm from '@renderer/components/confirmDialog'
import { arrangeLibraryMenu } from '@renderer/components/libraryMenuLayout'
import { handleSongExportMenuAction } from './songItemContextMenuExportActions'
import { restoreRecycleBinSelection } from '@renderer/utils/recycleBinRestore'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import emitter from '@renderer/utils/mitt'
import { analyzeFingerprintsForPaths } from '@renderer/utils/fingerprintActions'
import { invokeMetadataAutoFill } from '@renderer/utils/metadataAutoFill'
import { explainAcoustIdLookupBlock } from '@renderer/utils/acoustid'
import libraryUtils from '@renderer/utils/libraryUtils'
import { startAudioConvertFromFiles } from '@renderer/utils/audioConvertActions'
import { detectAudioQualityForFile } from '@renderer/utils/audioQualityActions'
import {
  showNeteaseSongInFolder,
  startNeteaseAudioConvert,
  startNeteaseBpmFix
} from '@renderer/utils/neteaseLocalActions'
import { promptAndStartTrackReanalysis } from '@renderer/utils/trackReanalysis'
import { addCueBatchMenu } from '@renderer/utils/cueBatchMenu'
import choiceDialog from '@renderer/components/choiceDialog'
import { normalizeArtistName, splitArtistNames } from '@shared/artistNames'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { setOrderBlockMenuAction } from '@shared/setOrderBlocks'
import {
  NETEASE_DOWNLOADED_UUID,
  isNeteasePlaylistUuid,
  getNeteasePlaylistId,
  parseNeteaseSongId
} from '@shared/netease'
import {
  deleteNeteaseLocalFiles,
  downloadNeteaseTracks,
  mapExistingNeteaseSongsToLocalFiles,
  mapNeteaseSongsToLocalFiles
} from '@renderer/utils/neteaseLocalFiles'
import { removeNeteasePlaylistTracks } from '@renderer/utils/neteaseActions'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import {
  getMusicSearchOpenFailedMessageKey,
  openMusicSearch,
  resolveMusicSearchMenuAction
} from '@renderer/utils/musicSearch'
import {
  buildSongItemMenuArr,
  createDefaultMenuArr,
  createMixtapeMenuArr,
  createNeteaseDownloadedMenuArr,
  createNeteaseSetStreamMenuArr,
  createNeteaseStreamMenuArr,
  createRecycleMenuArr,
  createSavedFilterMenuArr,
  createSetMenuArr,
  withoutRecordingAnalysisMenus
} from './songItemContextMenuMenus'
import { getSavedFilterTrackKey } from '@renderer/stores/savedSongFilters'
import {
  buildSavedFilterBpmFixTrackSources,
  collectSavedFilterSourceUuids,
  groupSavedFilterPathsForIcloudExport,
  resolveLocalSavedFilterLibrary,
  type SavedFilterContextMenuGuard
} from './savedFilterContextActions'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import type { LibraryTransferActionMode } from '@renderer/utils/libraryTransfer'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import {
  SONG_DELETE_MENU_NAMES,
  handleSongDeleteMenuAction
} from './songItemContextMenuDeleteActions'
import { canRemoveTracksFromNeteasePlaylist } from '@renderer/utils/neteasePlaylistContext'
import {
  applyTrackAttributesEdit,
  resolveTrackAttributeContextMenuPatch
} from '@renderer/utils/trackAttributesEdit'

// Type for the return value when a dialog needs to be opened by the parent
interface OpenDialogAction {
  action: 'openSelectSongListDialog'
  libraryName: 'CuratedLibrary' | 'FilterLibrary' | 'SetLibrary' | 'MixtapeLibrary'
  actionMode?: LibraryTransferActionMode
}

// 新增：用于表示歌曲被右键菜单操作移除的返回类型
interface SongsRemovedAction {
  action: 'songsRemoved'
  paths?: string[]
  itemIds?: string[]
}

interface MetadataUpdatedAction {
  action: 'metadataUpdated'
  song: ISongInfo
  oldFilePath?: string
}

interface MetadataBatchUpdatedAction {
  action: 'metadataBatchUpdated'
  updates: Array<{ song: ISongInfo; oldFilePath?: string }>
}

export function useSongItemContextMenu(
  songsAreaHostElementRef: Ref<InstanceType<typeof OverlayScrollbarsComponent> | null>, // For scrolling
  songsAreaState: ISongsAreaPaneRuntimeState,
  syncSongsAreaScrollMetrics?: () => void,
  savedFilter?: SavedFilterContextMenuGuard
) {
  const getErrorMessage = (error: unknown) =>
    error instanceof Error ? error.message : String(error || t('common.unknownError'))
  const runtime = useRuntimeStore() // Use the store directly
  const normalizePath = (p: string | undefined | null) =>
    normalizeFilePathForComparison(
      p,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )
  const getSavedFilterLibrary = () =>
    savedFilter?.active.value
      ? resolveLocalSavedFilterLibrary(savedFilter.query.value?.sourceLibrary)
      : null
  const isSavedFilterView = () => getSavedFilterLibrary() !== null
  const isMixtapeView = () =>
    libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type === 'mixtapeList'
  const isSetView = () =>
    libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type === 'setList'
  const isEffectiveMixtapeView = () =>
    isMixtapeView() || getSavedFilterLibrary() === 'MixtapeLibrary'
  const isEffectiveSetView = () => isSetView() || getSavedFilterLibrary() === 'SetLibrary'
  const isEffectiveLocalSongListView = () => {
    const library = getSavedFilterLibrary()
    return library === 'FilterLibrary' || library === 'CuratedLibrary'
  }
  const getRowKey = (song: ISongInfo) =>
    isSavedFilterView()
      ? getSavedFilterTrackKey(song)
      : isMixtapeView() && song.mixtapeItemId
        ? song.mixtapeItemId
        : isSetView() && song.setItemId
          ? song.setItemId
          : song.filePath
  const resolveSelectedKeys = () => songsAreaState.selectedSongFilePath
  const resolveSelectedFilePaths = (keys?: string[]) => {
    const selectedKeys = keys ?? resolveSelectedKeys()
    if (!isEffectiveMixtapeView() && !isEffectiveSetView()) {
      return selectedKeys.filter((p) => typeof p === 'string' && p.length > 0)
    }
    const map = new Map<string, string>()
    for (const item of songsAreaState.songInfoArr) {
      if (item.mixtapeItemId) {
        map.set(item.mixtapeItemId, item.filePath)
      }
      if (item.setItemId) {
        map.set(item.setItemId, item.filePath)
      }
    }
    return selectedKeys
      .map((key) => map.get(key) || key)
      .filter((p) => typeof p === 'string' && p.length > 0)
  }
  const resolveSelectedItemIds = (keys?: string[]) => {
    if (!isEffectiveMixtapeView()) return []
    const selectedKeys = keys ?? resolveSelectedKeys()
    const available = new Set(
      songsAreaState.songInfoArr
        .map((item) => item.mixtapeItemId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
    return selectedKeys.filter((key) => available.has(key))
  }
  const resolveSelectedSetItemIds = (keys?: string[]) => {
    if (!isEffectiveSetView()) return []
    const selectedKeys = keys ?? resolveSelectedKeys()
    const available = new Set(
      songsAreaState.songInfoArr
        .map((item) => item.setItemId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
    return selectedKeys.filter((key) => available.has(key))
  }
  const resolveSelectedSongs = (keys?: string[]) => {
    const selectedKeys = keys ?? resolveSelectedKeys()
    if (isEffectiveMixtapeView() || isEffectiveSetView()) {
      const selectedKeySet = new Set(selectedKeys)
      return songsAreaState.songInfoArr.filter((item) => selectedKeySet.has(getRowKey(item)))
    }
    const selectedFilePathSet = new RendererFilePathSet(resolveSelectedFilePaths(selectedKeys))
    return songsAreaState.songInfoArr.filter((item) => selectedFilePathSet.has(item.filePath))
  }
  const hasWarnedMissingAcoustId = ref(false)
  const warnAcoustIdMissing = () => {
    if (hasWarnedMissingAcoustId.value) return
    void (async () => {
      const lookupBlock = await explainAcoustIdLookupBlock()
      if (!lookupBlock) return
      hasWarnedMissingAcoustId.value = true
      void confirm({
        title: t('metadata.autoFillFingerprintHintTitle'),
        content: lookupBlock,
        confirmShow: false
      })
    })()
  }

  const resolveCuratedArtistMatches = (currentSong: ISongInfo) => {
    if (runtime.setting.enableCuratedArtistTracking === false) return []
    const savedFilterLibrary = getSavedFilterLibrary()
    if (savedFilterLibrary) {
      if (savedFilterLibrary !== 'FilterLibrary') return []
    } else if (runtime.libraryAreaSelected !== 'FilterLibrary') {
      return []
    }
    const favorites = runtime.curatedArtistFavorites || []
    const matchedArtists: string[] = []
    const seen = new Set<string>()
    for (const artistName of splitArtistNames(currentSong?.artist)) {
      const normalized = normalizeArtistName(artistName)
      if (!normalized || seen.has(normalized)) continue
      const matchedFavorite = favorites.find(
        (item) => normalizeArtistName(item?.name) === normalized
      )
      if (!matchedFavorite) continue
      seen.add(normalized)
      matchedArtists.push(String(matchedFavorite.name || artistName).trim() || artistName)
    }
    return matchedArtists
  }

  let contextMenuRequest = 0

  const showAndHandleSongContextMenu = async (
    event: MouseEvent,
    song: ISongInfo
  ): Promise<
    | OpenDialogAction
    | SongsRemovedAction
    | MetadataUpdatedAction
    | MetadataBatchUpdatedAction
    | null
  > => {
    if (savedFilter?.active.value && savedFilter.sourceChanging.value) return null
    const request = ++contextMenuRequest
    const songListUUID = songsAreaState.songListUUID
    const savedFilterLibrary = getSavedFilterLibrary()
    const savedFilterRevisionAtOpen = savedFilter?.sourceRevision.value
    const isContextCurrent = () =>
      request === contextMenuRequest &&
      songListUUID === songsAreaState.songListUUID &&
      (!savedFilter?.active.value ||
        (!savedFilter.sourceChanging.value &&
          savedFilter.sourceRevision.value === savedFilterRevisionAtOpen))
    const isRecycleBinView = songsAreaState.songListUUID === RECYCLE_BIN_UUID
    const isRecordingLibraryView = songsAreaState.songListUUID === RECORDING_LIBRARY_UUID
    const isExternalView = songsAreaState.songListUUID === EXTERNAL_PLAYLIST_UUID
    const isNeteaseStreamView = isNeteasePlaylistUuid(songsAreaState.songListUUID)
    const isNeteaseDownloadedView = songsAreaState.songListUUID === NETEASE_DOWNLOADED_UUID
    const matchedCuratedArtists = resolveCuratedArtistMatches(song)
    const matchedCuratedArtist = matchedCuratedArtists[0] || ''
    if (songsAreaState.selectedSongFilePath.indexOf(getRowKey(song)) === -1) {
      songsAreaState.selectedSongFilePath = [getRowKey(song)]
    }

    const selectedSongsForMenu = resolveSelectedSongs()
    const setHasNeteaseStream =
      isEffectiveSetView() && selectedSongsForMenu.some(isNeteaseStreamSong)
    /**
     * 网易云歌单里的行只有 `frkb-preview://` 流地址。
     * 需要真实文件的操作（分析、改名、转码、写 DVS 播放列表）先落成 `.store/` 文件再继续；
     * 下载失败的一首不往下传，避免把 URL 当磁盘路径送进文件系统。
     */
    const resolveLocalSongsForAction = async (): Promise<ISongInfo[] | null> => {
      if (!isNeteaseStreamView) return resolveSelectedSongs()
      const mapped = await mapNeteaseSongsToLocalFiles(resolveSelectedSongs())
      return mapped.length > 0 ? mapped : null
    }
    const resolveLocalFilePathsForAction = async (): Promise<string[] | null> => {
      const songs = await resolveLocalSongsForAction()
      if (!songs) return null
      return songs.map((item) => item.filePath).filter((filePath) => Boolean(filePath))
    }
    const baseMenuArr = savedFilterLibrary
      ? createSavedFilterMenuArr(savedFilterLibrary, { setHasNeteaseStream })
      : isMixtapeView()
        ? createMixtapeMenuArr()
        : isRecycleBinView
          ? createRecycleMenuArr()
          : isNeteaseStreamView
            ? createNeteaseStreamMenuArr(song.neteaseDownloaded === true, {
                canRemoveFromPlaylist: canRemoveTracksFromNeteasePlaylist(
                  runtime.libraryTree,
                  songsAreaState.songListUUID
                )
              })
            : isNeteaseDownloadedView
              ? createNeteaseDownloadedMenuArr(songsAreaState.songListUUID)
              : isSetView()
                ? setHasNeteaseStream
                  ? createNeteaseSetStreamMenuArr()
                  : createSetMenuArr(songsAreaState.songListUUID)
                : createDefaultMenuArr(songsAreaState.songListUUID)
    const menuWithSourceLabel = isRecordingLibraryView
      ? withoutRecordingAnalysisMenus(baseMenuArr)
      : baseMenuArr
    let menuArr = buildSongItemMenuArr(menuWithSourceLabel, matchedCuratedArtists)
    menuArr.push([{ menuName: 'library.viewSetLocations' }])
    let versions: RelatedTrackVersion[] = []
    if (selectedSongsForMenu.length > 1) {
      menuArr.push([{ menuName: 'playlist.calculateSetDuration' }])
    }
    if (isExternalView)
      menuArr = menuArr
        .map((group) =>
          group
            .filter((item) => item.menuName !== 'bpmFix.menu')
            .flatMap<IMenu>((item) => {
              if (item.menuName === 'tracks.deleteTracks')
                return [{ ...item, menuName: 'tracks.removeFromAudition' }]
              if (item.menuName === 'tracks.deleteAllAbove')
                return [
                  { ...item, menuName: 'tracks.removeAboveFromAudition' },
                  { menuName: 'tracks.recycleOriginal' }
                ]
              return [item]
            })
        )
        .filter((group) => group.length > 0)
    // Only disk-backed FRKB playlists participate; the main process revalidates UUID + paths.
    const localNode = libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)
    const priorityPaths = selectedSongsForMenu
      .filter((item) => !isNeteaseStreamSong(item))
      .map((item) => item.filePath)
    if (
      !isRecycleBinView &&
      !isRecordingLibraryView &&
      !isExternalView &&
      !isNeteaseStreamView &&
      !isNeteaseDownloadedView &&
      (localNode?.type === 'songList' ||
        isSetView() ||
        isEffectiveLocalSongListView() ||
        isEffectiveSetView()) &&
      priorityPaths.length > 0
    ) {
      const analysisGroup = menuArr.find((group) =>
        group.some((item) => item.menuName === 'tracks.clearTrackCache')
      )
      if (analysisGroup) {
        const count: number | null = await window.electron.ipcRenderer
          .invoke('key-analysis:prioritize-pending', priorityPaths, 'check')
          .catch(() => null)
        if (count && count > 0) analysisGroup.unshift({ menuName: 'tracks.prioritizeAnalysis' })
      }
    }
    let localLibrary = localNode
    const ancestry = new Set<string>()
    while (localLibrary && localLibrary.type !== 'library' && !ancestry.has(localLibrary.uuid)) {
      ancestry.add(localLibrary.uuid)
      localLibrary = libraryUtils.getFatherLibraryTreeByUUID(localLibrary.uuid)
    }
    const isLocalFilterOrCuratedSongList =
      (localNode?.type === 'songList' &&
        ['FilterLibrary', 'CuratedLibrary'].includes(localLibrary?.dirName || '')) ||
      isEffectiveLocalSongListView()
    if (!isRecycleBinView && !isExternalView && isLocalFilterOrCuratedSongList) {
      menuArr.push([{ menuName: 'metadata.filenameMenu' }])
      const [versionResult, icloudResult] = await Promise.allSettled([
        songsAreaState.selectedSongFilePath.length === 1 && !song.fileMissing
          ? (window.electron.ipcRenderer.invoke('track-versions:list', song.filePath) as Promise<
              RelatedTrackVersion[]
            >)
          : [],
        runtime.setting.showIcloudLibraryIcon !== false ? refreshIcloudState() : null
      ])
      if (versionResult.status === 'fulfilled' && versionResult.value.length > 0) {
        versions = versionResult.value
        menuArr.push([{ menuName: 'tracks.viewTrackVersions' }])
      }
      const canExportToIcloud =
        !savedFilterLibrary || groupSavedFilterPathsForIcloudExport(selectedSongsForMenu).length > 0
      if (icloudResult.status === 'fulfilled' && icloudResult.value?.visible && canExportToIcloud) {
        menuArr.push([{ menuName: 'icloud.exportCloud' }])
      }
    }
    if (!isContextCurrent()) return null
    const blockAction =
      !savedFilterLibrary && isSetView() ? setOrderBlockMenuAction(selectedSongsForMenu) : null
    if (blockAction) {
      menuArr.splice(1, 0, [
        {
          menuName:
            blockAction === 'lock'
              ? 'playlist.setAutoOrderLockBlock'
              : 'playlist.setAutoOrderUnlockBlock'
        }
      ])
    }
    const handleCueMenu =
      !isRecycleBinView &&
      !isRecordingLibraryView &&
      !isExternalView &&
      !isNeteaseStreamView &&
      !isNeteaseDownloadedView &&
      !setHasNeteaseStream &&
      (localNode?.type === 'songList' || isEffectiveSetView() || isEffectiveLocalSongListView())
        ? addCueBatchMenu(menuArr, selectedSongsForMenu)
        : null
    const handleLock = addAnalysisLockMenu(
      menuArr,
      selectedSongsForMenu.filter((item) => !item.fileMissing).map(analysisFilePath)
    )
    const result = await rightClickMenu({
      menuArr: arrangeLibraryMenu(menuArr, 'tracks'),
      clickEvent: event
    })

    if (result === 'cancel' || !isContextCurrent() || isCloudListActive() || isCloudSong(song))
      return null
    if (await handleLock(result.menuName)) return null
    if (handleCueMenu && (await handleCueMenu(result))) return null
    const trackAttributePatch = resolveTrackAttributeContextMenuPatch(result.menuName)
    if (trackAttributePatch) {
      const targetSongs = resolveSelectedSongs()
      await applyTrackAttributesEdit(targetSongs.length ? targetSongs : [song], trackAttributePatch)
      return null
    }
    if (
      result.menuName === 'playlist.setAutoOrderLockBlock' ||
      result.menuName === 'playlist.setAutoOrderUnlockBlock'
    ) {
      const op = result.menuName === 'playlist.setAutoOrderLockBlock' ? 'lock' : 'unlock'
      const itemIds = selectedSongsForMenu.flatMap((item) =>
        item.setItemId ? [item.setItemId] : []
      )
      try {
        const saved = (await window.electron.ipcRenderer.invoke('setList:auto-order', {
          playlistUuid: songsAreaState.songListUUID,
          action: 'set-blocks',
          op,
          itemIds
        })) as { status?: string }
        emitter.emit('songsArea/clipboardHint', {
          message: t(
            saved.status === 'blocks-updated'
              ? op === 'lock'
                ? 'playlist.setAutoOrderBlockSavedNow'
                : 'playlist.setAutoOrderBlockRemovedNow'
              : saved.status === 'rejected'
                ? 'playlist.setAutoOrderBlockNeedRun'
                : 'playlist.setAutoOrderBlockFailed'
          )
        })
        if (saved.status === 'blocks-updated') {
          emitter.emit('setList/itemsChanged', { uuids: [songsAreaState.songListUUID] })
        }
      } catch (error) {
        console.error('[setList] save order block failed', error)
        emitter.emit('songsArea/clipboardHint', {
          message: t('playlist.setAutoOrderBlockFailed')
        })
      }
      return null
    }
    if (result.menuName === 'library.viewSetLocations') {
      const { default: showSetTrackLocations } =
        await import('@renderer/components/setTrackLocationsDialog')
      showSetTrackLocations(song)
      return null
    }
    if (result.menuName === 'tracks.viewTrackVersions') {
      const { default: showTrackVersionsDialog } =
        await import('@renderer/components/trackVersionsDialog')
      await showTrackVersionsDialog(song, versions)
      return null
    }
    if (result.menuName === 'icloud.exportCloud') {
      if (savedFilterLibrary) {
        const selected = resolveSelectedSongs()
        const groups = groupSavedFilterPathsForIcloudExport(selected.length ? selected : [song])
        if (groups.length) openIcloudExportGroups(groups)
        return null
      }
      const paths = resolveSelectedFilePaths()
      openIcloudExport(songsAreaState.songListUUID, paths.length ? paths : [song.filePath])
      return null
    }

    if (result.menuName === 'netease.downloadToLocal') {
      if (setHasNeteaseStream) {
        if (songsAreaState.songListUUID !== songListUUID) return null
        const rows = resolveSelectedSongs(selectedSongsForMenu.map(getRowKey))
        await mapNeteaseSongsToLocalFiles(rows.filter(isNeteaseStreamSong))
        return null
      }
      const songId = song.neteaseSongId || ''
      if (songId) await downloadNeteaseTracks([songId])
      return null
    }
    if (result.menuName === 'netease.removeLocalFile') {
      const ids = resolveSelectedSongs()
        .map((item) => String(item.neteaseSongId || ''))
        .filter((id) => id.length > 0)
      const fallback = String(song.neteaseSongId || '')
      await deleteNeteaseLocalFiles(ids.length > 0 ? ids : fallback ? [fallback] : [])
      return null
    }

    if (result.menuName === 'netease.removeFromPlaylist') {
      const playlistId = getNeteasePlaylistId(songsAreaState.songListUUID)
      const ids = resolveSelectedSongs()
        .map((item) => String(item.neteaseSongId || parseNeteaseSongId(item.filePath) || ''))
        .filter((id) => id.length > 0)
      const fallback = String(song.neteaseSongId || parseNeteaseSongId(song.filePath) || '')
      await removeNeteasePlaylistTracks({
        playlistId,
        songIds: ids.length > 0 ? ids : fallback ? [fallback] : []
      })
      return null
    }

    if (result.menuName === 'playlist.calculateSetDuration') {
      const { default: openSetDurationDialog } =
        await import('@renderer/components/setDurationDialog')
      await openSetDurationDialog(selectedSongsForMenu)
      return null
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
      return null
    }

    if (SONG_DELETE_MENU_NAMES.has(result.menuName)) {
      return await handleSongDeleteMenuAction(result.menuName, song, {
        songsAreaState,
        runtime,
        songsAreaHostElementRef,
        syncSongsAreaScrollMetrics,
        isMixtapeView: isEffectiveMixtapeView,
        isSetView: isEffectiveSetView,
        isRecycleBinView,
        isExternalView,
        savedFilterLibrary,
        normalizePath,
        getRowKey,
        resolveSelectedKeys,
        resolveSelectedSongs,
        resolveSelectedFilePaths,
        resolveSelectedItemIds,
        resolveSelectedSetItemIds
      })
    }

    switch (result.menuName) {
      case 'savedFilters.locateInMixtape':
        openMixtapeTrack(
          savedFilterLibrary ? song.savedFilterSourceUuid : songListUUID,
          song.mixtapeItemId
        )
        return null
      case 'recycleBin.restoreToOriginal': {
        const paths = await restoreRecycleBinSelection(runtime, resolveSelectedFilePaths())
        return paths.length ? { action: 'songsRemoved', paths } : null
      }
      case 'metadata.filenameMenu': {
        const { openFilenameTags } = await import('@renderer/components/openFilenameTags')
        const songs = await openFilenameTags(selectedSongsForMenu.map((item) => item.filePath))
        return songs.length
          ? {
              action: 'metadataBatchUpdated',
              updates: songs.map((song) => ({ song }))
            }
          : null
      }
      case 'tracks.editMetadata': {
        const { default: openEditMetadataDialog } =
          await import('@renderer/components/editMetadataDialog')
        const dialogResult = await openEditMetadataDialog({
          filePath: song.filePath
        })
        if (dialogResult && dialogResult !== 'cancel') {
          return {
            action: 'metadataUpdated',
            song: dialogResult.updatedSongInfo,
            oldFilePath: dialogResult.oldFilePath
          }
        }
        return null
      }
      case 'metadata.autoFillMenu': {
        if (runtime.isProgressing) {
          await confirm({
            title: t('dialog.hint'),
            content: [t('import.waitForTask')],
            confirmShow: false
          })
          return null
        }
        const selectedFiles = resolveSelectedFilePaths()
        if (!selectedFiles.length) {
          await confirm({
            title: t('dialog.hint'),
            content: [t('metadata.autoFillNeedSelection')],
            confirmShow: false
          })
          return null
        }
        warnAcoustIdMissing()
        runtime.isProgressing = true
        let summary: IMetadataAutoFillSummary | null = null
        let hadError = false
        try {
          summary = await invokeMetadataAutoFill(selectedFiles)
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
          return null
        }
        const { default: openAutoSummary } =
          await import('@renderer/components/autoMetadataSummaryDialog')
        await openAutoSummary(summary)
        const updates =
          summary.items
            ?.filter((item) => item.status === 'applied' && item.updatedSongInfo)
            .map((item) => ({
              song: item.updatedSongInfo as ISongInfo,
              oldFilePath: item.oldFilePath
            })) || []
        if (updates.length) {
          return {
            action: 'metadataBatchUpdated',
            updates
          }
        }
        return null
      }
      case 'tracks.detectAudioQuality': {
        let targetSong = song
        if (
          isNeteaseStreamView ||
          isNeteaseStreamSong(song) ||
          selectedSongsForMenu.some(isNeteaseStreamSong)
        ) {
          const mapped = await mapNeteaseSongsToLocalFiles([song])
          if (!mapped.length) return null
          targetSong = mapped[0]
        }
        await detectAudioQualityForFile({
          filePath: targetSong.filePath,
          songTitle: targetSong.title
        })
        return null
      }
      case 'tracks.convertFormat': {
        if (
          isNeteaseStreamView ||
          isNeteaseDownloadedView ||
          isNeteaseStreamSong(song) ||
          selectedSongsForMenu.some(isNeteaseStreamSong)
        ) {
          await startNeteaseAudioConvert(resolveSelectedSongs(), runtime.setting.audioExt)
          return null
        }
        const selected = resolveSelectedSongs()
        const files = resolveSelectedFilePaths()
        try {
          await startAudioConvertFromFiles({
            files,
            allowedSourceExts: runtime.setting.audioExt,
            songListUUID: savedFilterLibrary ? undefined : songsAreaState.songListUUID,
            songListUUIDs: savedFilterLibrary ? collectSavedFilterSourceUuids(selected) : undefined
          })
        } catch {
          // 忽略错误，由主进程统一上报
        }
        return null
      }
      case 'bpmFix.menu': {
        if (
          isNeteaseStreamView ||
          isNeteaseDownloadedView ||
          isNeteaseStreamSong(song) ||
          selectedSongsForMenu.some(isNeteaseStreamSong)
        ) {
          await startNeteaseBpmFix(resolveSelectedSongs())
          return null
        }
        if (savedFilterLibrary) {
          const trackSources = buildSavedFilterBpmFixTrackSources(resolveSelectedSongs())
          if (trackSources.length === 0) return null
          const { startBpmFix } = await import('@renderer/utils/bpmFixActions')
          await startBpmFix({
            filePaths: trackSources.map((item) => item.filePath),
            songListUUID: trackSources[0].songListUUID,
            songListPath: trackSources[0].songListPath,
            trackSources
          })
          return null
        }
        const files = await resolveLocalFilePathsForAction()
        if (!files || files.length === 0) return null
        const { startBpmFix } = await import('@renderer/utils/bpmFixActions')
        await startBpmFix({
          filePaths: files,
          songListUUID: songsAreaState.songListUUID,
          songListPath: libraryUtils.findDirPathByUuid(songsAreaState.songListUUID) || ''
        })
        return null
      }
      case 'stemSeparation.menu': {
        if (
          !isNeteaseStreamView &&
          (isNeteaseStreamSong(song) || selectedSongsForMenu.some(isNeteaseStreamSong))
        ) {
          return null
        }
        let targetSong = song
        if (isNeteaseStreamView) {
          const mapped = await mapNeteaseSongsToLocalFiles([song])
          if (!mapped.length) return null
          targetSong = mapped[0]
        }
        const { default: openLibraryStemSeparationDialog } =
          await import('@renderer/components/libraryStemSeparationDialog')
        await openLibraryStemSeparationDialog({
          filePath: targetSong.filePath,
          songTitle: targetSong.title
        })
        return null
      }
      case 'similarTracks.menu': {
        const seeds = resolveSelectedSongs()
        if (!seeds.length) return null
        const { default: openBatchSimilarTracksDialog } =
          await import('@renderer/components/batchSimilarTracksDialog')
        await openBatchSimilarTracksDialog(seeds)
        return null
      }
      case 'fingerprints.analyzeAndAdd': {
        if (isNeteaseStreamSong(song) || selectedSongsForMenu.some(isNeteaseStreamSong)) {
          return null
        }
        const files = resolveSelectedFilePaths()
        await analyzeFingerprintsForPaths(files, { origin: 'selection' })
        return null
      }
      case 'library.removeCuratedArtistFavorite': {
        if (matchedCuratedArtists.length <= 0) return null
        let artistToRemove = matchedCuratedArtist
        if (matchedCuratedArtists.length === 1) {
          const res = await confirm({
            confirmText: t('library.removeCuratedArtistFavoriteTitle'),
            title: t('library.removeCuratedArtistFavoriteTitle'),
            content: [t('library.removeCuratedArtistFavoriteConfirm', { artist: artistToRemove })]
          })
          if (res !== 'confirm') return null
        } else {
          const selectedArtistKey = await choiceDialog({
            title: t('library.removeCuratedArtistFavoriteTitle'),
            content: [
              t('library.removeCuratedArtistFavoriteSelectHint'),
              t('library.removeCuratedArtistFavoriteSelectDesc')
            ],
            options: [
              ...matchedCuratedArtists.map((artist) => ({
                key: `artist:${normalizeArtistName(artist)}`,
                label: artist
              })),
              { key: 'cancel', label: t('common.cancel') }
            ],
            innerHeight: Math.min(220 + matchedCuratedArtists.length * 42, 420),
            innerWidth: 520
          })
          if (selectedArtistKey === 'cancel') return null
          artistToRemove =
            matchedCuratedArtists.find(
              (artist) => `artist:${normalizeArtistName(artist)}` === selectedArtistKey
            ) || ''
          if (!artistToRemove) return null
        }
        try {
          await window.electron.ipcRenderer.invoke('curatedArtists:remove', artistToRemove)
        } catch (error: unknown) {
          await confirm({
            title: t('common.error'),
            content: [getErrorMessage(error)],
            confirmShow: false
          })
        }
        return null
      }
      case 'library.moveToCurated':
        return {
          action: 'openSelectSongListDialog',
          libraryName: 'CuratedLibrary',
          actionMode: 'move'
        }
      case 'library.copyToCurated':
        return {
          action: 'openSelectSongListDialog',
          libraryName: 'CuratedLibrary',
          actionMode: 'copy'
        }
      case 'library.moveToFilter':
        return {
          action: 'openSelectSongListDialog',
          libraryName: 'FilterLibrary',
          actionMode: 'move'
        }
      case 'library.copyToFilter':
        return {
          action: 'openSelectSongListDialog',
          libraryName: 'FilterLibrary',
          actionMode: 'copy'
        }
      case 'library.addToSet':
        return { action: 'openSelectSongListDialog', libraryName: 'SetLibrary' }
      case 'library.addToMixtape':
        return { action: 'openSelectSongListDialog', libraryName: 'MixtapeLibrary' }
      case 'tracks.exportTracks':
      case 'usbImport.menu':
      case 'rekordboxXmlExport.menuExportSelectedTracks':
      case 'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks':
      case 'library.writeToSeratoPlaylist':
      case 'library.writeToEngineDjPlaylist':
      case 'library.writeToTraktorPlaylist':
        return handleSongExportMenuAction(result.menuName, {
          songsAreaState,
          runtime,
          isSetView: isEffectiveSetView,
          isMixtapeView: isEffectiveMixtapeView,
          isExternalView,
          isNeteaseView: isNeteaseStreamView || isNeteaseDownloadedView,
          savedFilterLibrary,
          hasStreamSong:
            isNeteaseStreamSong(song) || selectedSongsForMenu.some(isNeteaseStreamSong),
          normalizePath,
          resolveSelectedSongs,
          resolveLocalSongsForAction
        })
      case 'tracks.showInFileExplorer':
        if (isNeteaseStreamView || isNeteaseDownloadedView || isNeteaseStreamSong(song)) {
          await showNeteaseSongInFolder(song)
          break
        }
        window.electron.ipcRenderer.send('show-item-in-folder', song.filePath)
        break
      case 'tracks.prioritizeAnalysis': {
        const count: number | null = await window.electron.ipcRenderer
          .invoke('key-analysis:prioritize-pending', priorityPaths, 'apply')
          .catch(() => null)
        const message =
          count === null
            ? t('tracks.prioritizeAnalysisFailed')
            : count === 0
              ? t('tracks.prioritizeAnalysisNone')
              : t('tracks.prioritizeAnalysisDone', { count })
        await confirm({
          title: t('tracks.prioritizeAnalysis'),
          content: [message],
          confirmShow: false
        })
        break
      }
      case 'tracks.clearTrackCache': {
        // 分析只能用已经在 `.store` 里的文件，不能走 resolveLocalSongsForAction（那会下载）。
        const selected = resolveSelectedSongs()
        const hasNeteaseStream =
          isNeteaseStreamView ||
          isNeteaseDownloadedView ||
          isNeteaseStreamSong(song) ||
          selected.some(isNeteaseStreamSong)
        const localSongs = hasNeteaseStream
          ? await mapExistingNeteaseSongsToLocalFiles(selected)
          : await resolveLocalSongsForAction()
        if (!localSongs || localSongs.length === 0) return null
        await promptAndStartTrackReanalysis(
          localSongs.map((item) => item.filePath),
          localSongs
        )
        break
      }
    }
    return null // Default return if no dialog action
  }

  const deleteSelectedSongs = async () => {
    const savedFilterLibrary = getSavedFilterLibrary()
    if (!savedFilterLibrary || savedFilter?.sourceChanging.value) return null
    const selected = resolveSelectedSongs()
    if (!selected.length) return null
    const menuName =
      savedFilterLibrary === 'SetLibrary' ? 'library.removeFromSet' : 'tracks.deleteTracks'
    return await handleSongDeleteMenuAction(menuName, selected[0], {
      songsAreaState,
      runtime,
      songsAreaHostElementRef,
      syncSongsAreaScrollMetrics,
      isMixtapeView: isEffectiveMixtapeView,
      isSetView: isEffectiveSetView,
      isRecycleBinView: false,
      isExternalView: false,
      savedFilterLibrary,
      normalizePath,
      getRowKey,
      resolveSelectedKeys,
      resolveSelectedSongs,
      resolveSelectedFilePaths,
      resolveSelectedItemIds,
      resolveSelectedSetItemIds
    })
  }

  return {
    showAndHandleSongContextMenu,
    deleteSelectedSongs
  }
}
