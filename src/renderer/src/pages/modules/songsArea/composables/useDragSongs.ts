import { buildSongAnalysisSnapshot, chooseSetCueSongs } from '@renderer/utils/setCueSelection'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import {
  RendererFilePathMap,
  RendererFilePathSet,
  sameRendererFilePath
} from '@renderer/utils/filePathComparison'

import { ref, computed, getCurrentScope, onScopeDispose } from 'vue'
import { type ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { ISongInfo } from '../../../../../../types/globals'
import emitter from '@renderer/utils/mitt'
import { copySongCueDefinitionsToTargets } from '@renderer/utils/songCueTransfer'
import { buildMixtapeDragSessionItem } from '@renderer/utils/mixtapeDragSession'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import { appendExternalSongsToSet } from '@renderer/utils/setCustody'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { type MoveSongsToDirSummary, useSongMoveTransaction } from './useSongMoveTransaction'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { isNeteaseStoreCopyOnlySource } from '@renderer/utils/libraryTransfer'
import { appendNeteaseSongsToSet } from '@renderer/utils/neteaseLocalFiles'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import { NETEASE_DOWNLOADED_UUID, isNeteasePlaylistUuid } from '@shared/netease'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { appendDownloadedFilesToMixtape } from '@renderer/utils/mixtapePlaylistAppend'
import {
  externalDjSourceName,
  isExternalDjPlaybackSource
} from '@renderer/utils/externalDjPlaybackSource'
import { isSavedSongFilterUuid } from '@renderer/stores/savedSongFilters'
import { resolvePlaybackSavedFilterLibrary } from '@renderer/pages/modules/songPlayer/playbackSavedFilterSource'
import { collectSavedFilterSourceUuids } from './savedFilterContextActions'
import { t } from '@renderer/utils/translate'

interface DragSongData {
  songFilePaths: string[]
  sourceLibraryName: string
  sourceSongListUUID: string
  sourceMixtapeItemIds?: string[]
}

type SongDragMode = 'internal' | 'external'

type StartDragSongsOptions = {
  songFilePaths?: string[]
  sourceMixtapeItemIds?: string[]
  dragMode?: SongDragMode
  cartOnly?: boolean
}

interface UseDragSongsParams {
  songsAreaState?: ISongsAreaPaneRuntimeState
}

let activeGlobalDragToken = 0

export function useDragSongs(params: UseDragSongsParams = {}) {
  const runtime = useRuntimeStore()
  const songsAreaState = params.songsAreaState ?? runtime.songsArea
  const { prepareSongMove } = useSongMoveTransaction()
  const isDragging = ref(false)
  const dragData = ref<DragSongData | null>(null)
  let dragCleanupTimer: ReturnType<typeof setTimeout> | null = null
  let ownedDragToken = 0
  let activeDragMode: SongDragMode = 'internal'
  let windowListenersBound = false

  const clearDragCleanupTimer = () => {
    if (dragCleanupTimer) {
      clearTimeout(dragCleanupTimer)
      dragCleanupTimer = null
    }
  }
  const detachWindowDragListeners = () => {
    if (!windowListenersBound) return
    windowListenersBound = false
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('dragend', handleWindowDragEnd, true)
      window.removeEventListener('blur', handleWindowBlur)
      window.removeEventListener('focus', handleWindowFocus)
      window.removeEventListener('keydown', handleWindowKeyDown, true)
      window.removeEventListener('pointermove', handleWindowPointerMove, true)
    }
  }
  const handleWindowDragEnd = () => {
    if (ownedDragToken !== activeGlobalDragToken) {
      detachWindowDragListeners()
      return
    }
    scheduleDragCleanup(150)
  }
  const handleWindowBlur = () => {
    if (ownedDragToken !== activeGlobalDragToken) {
      detachWindowDragListeners()
      return
    }
    if (activeDragMode === 'internal') endDragSongs()
  }
  const handleWindowFocus = () => {
    if (ownedDragToken !== activeGlobalDragToken) {
      detachWindowDragListeners()
      return
    }
    if (activeDragMode === 'external') scheduleDragCleanup(200)
  }
  const handleWindowKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    if (ownedDragToken !== activeGlobalDragToken) {
      detachWindowDragListeners()
      return
    }
    if (activeDragMode === 'internal') endDragSongs()
  }
  const handleWindowPointerMove = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || (event.buttons & 1) !== 0) return
    if (ownedDragToken !== activeGlobalDragToken) {
      detachWindowDragListeners()
      return
    }
    endDragSongs()
  }
  const attachWindowDragListeners = () => {
    if (windowListenersBound) return
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      windowListenersBound = true
      window.addEventListener('dragend', handleWindowDragEnd, true)
      window.addEventListener('blur', handleWindowBlur)
      window.addEventListener('focus', handleWindowFocus)
      window.addEventListener('keydown', handleWindowKeyDown, true)
      window.addEventListener('pointermove', handleWindowPointerMove, true)
    }
  }
  const setRuntimeDragState = (
    filePaths: string[],
    sourceSongListUUID: string,
    sourceMixtapeItemIds: string[] = [],
    dragMode: SongDragMode = 'internal',
    primarySong: ISongInfo | null = null,
    cartOnly = false
  ) => {
    runtime.externalLibraryDrag = null
    runtime.songDragActive = true
    runtime.songDragMode = dragMode
    runtime.draggingSongFilePaths = [...filePaths]
    runtime.draggingPrimarySong = primarySong ? { ...primarySong } : null
    runtime.dragSourceSongListUUID = sourceSongListUUID
    runtime.dragSourceMixtapeItemIds = [...sourceMixtapeItemIds]
    runtime.songDragCartOnly = cartOnly
    runtime.songDragOriginDeck = ''
  }
  const clearRuntimeDragState = () => {
    runtime.externalLibraryDrag = null
    runtime.songDragActive = false
    runtime.songDragMode = ''
    runtime.draggingSongFilePaths = []
    runtime.draggingPrimarySong = null
    runtime.draggingSetSongs = []
    runtime.dragSourceSongListUUID = ''
    runtime.dragSourceMixtapeItemIds = []
    runtime.songDragCartOnly = false
    runtime.songDragOriginDeck = ''
  }
  const normalizeUniqueStrings = (values: unknown[]): string[] =>
    Array.from(
      new Set(
        values
          .filter((value) => typeof value === 'string')
          .map((value) => String(value).trim())
          .filter(Boolean)
      )
    )
  const isNoBpmMixtapeItem = (item: { info?: unknown } | null | undefined) =>
    Boolean(
      item &&
      typeof item.info === 'object' &&
      item.info !== null &&
      !Array.isArray(item.info) &&
      (item.info as { beatGridStatus?: unknown }).beatGridStatus === 'no-bpm'
    )
  const emitNoBpmMixtapeHint = (count: number) => {
    const skipped = Math.max(0, Math.round(Number(count) || 0))
    if (skipped <= 0) return
    try {
      emitter.emit('songsArea/clipboardHint', {
        message:
          skipped > 1 ? t('mixtape.noBpmSkipped', { count: skipped }) : t('mixtape.noBpmBlocked')
      })
    } catch {}
  }
  const normalizePath = (p: string | undefined | null) =>
    normalizeFilePathForComparison(
      p,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )

  const resolveSourceSongsAreaState = (sourceSongListUUID: string) => {
    if (songsAreaState.songListUUID === sourceSongListUUID) return songsAreaState
    for (const pane of ['single', 'left', 'right'] as const) {
      const paneState = runtime.songsAreaPanels.panes[pane]
      if (paneState.songListUUID === sourceSongListUUID) {
        return paneState
      }
    }
    return runtime.songsArea
  }

  const sortFilePathsByVisibleSongOrder = (filePaths: string[], songs: ISongInfo[]) => {
    const normalizedSet = new RendererFilePathSet(
      filePaths.map((item) => String(item || '').trim()).filter(Boolean)
    )
    if (normalizedSet.size <= 1) return [...normalizedSet]
    const ordered = songs
      .map((song) => String(song.filePath || '').trim())
      .filter((filePath) => normalizedSet.has(filePath))
    if (ordered.length === normalizedSet.size) return ordered
    const seen = new RendererFilePathSet(ordered)
    return [...ordered, ...[...normalizedSet].filter((filePath) => !seen.has(filePath))]
  }

  /**
   * 开始拖拽歌曲
   * @param songOrSongs - 单个歌曲或歌曲数组
   * @param sourceLibraryName - 源库名称
   * @param sourceSongListUUID - 源歌单UUID
   */
  const startDragSongs = (
    songOrSongs: ISongInfo | ISongInfo[],
    sourceLibraryName: string,
    sourceSongListUUID: string,
    options?: StartDragSongsOptions
  ): string[] => {
    clearDragCleanupTimer()
    // 如果是单个歌曲且没有被选中，则只拖拽该歌曲
    // 如果是单个歌曲但已被选中，则拖拽所有选中的歌曲
    // 如果传入的是数组，则拖拽整个数组
    let songFilePaths: string[]
    const optionPaths = normalizeUniqueStrings(
      Array.isArray(options?.songFilePaths) ? options.songFilePaths : []
    )
    const sourceMixtapeItemIds = normalizeUniqueStrings(
      Array.isArray(options?.sourceMixtapeItemIds) ? options.sourceMixtapeItemIds : []
    )
    const dragMode: SongDragMode = options?.dragMode === 'external' ? 'external' : 'internal'

    if (optionPaths.length > 0) {
      songFilePaths = optionPaths
    } else {
      if (Array.isArray(songOrSongs)) {
        songFilePaths = songOrSongs.map((song) => song.filePath)
      } else {
        const singleSong = songOrSongs
        const isSelected = songsAreaState.selectedSongFilePath.some((filePath) =>
          sameRendererFilePath(filePath, singleSong.filePath)
        )

        if (isSelected && songsAreaState.selectedSongFilePath.length > 0) {
          // 如果这首歌被选中且有其他选中的歌曲，拖拽所有选中的歌曲
          songFilePaths = [...songsAreaState.selectedSongFilePath]
        } else {
          // 否则只拖拽这首歌
          songFilePaths = [singleSong.filePath]
        }
      }
    }

    dragData.value = {
      songFilePaths,
      sourceLibraryName,
      sourceSongListUUID,
      sourceMixtapeItemIds
    }
    runtime.draggingSetSongs = (Array.isArray(songOrSongs) ? songOrSongs : [songOrSongs]).filter(
      (song) => !!song.setItemId
    )
    const primarySong = Array.isArray(songOrSongs) ? (songOrSongs[0] ?? null) : songOrSongs
    isDragging.value = true
    activeGlobalDragToken += 1
    ownedDragToken = activeGlobalDragToken
    activeDragMode = dragMode
    setRuntimeDragState(
      songFilePaths,
      sourceSongListUUID,
      sourceMixtapeItemIds,
      dragMode,
      primarySong,
      Boolean(options?.cartOnly)
    )
    attachWindowDragListeners()
    return songFilePaths
  }

  /**
   * 结束拖拽
   */
  const endDragSongs = () => {
    isDragging.value = false
    dragData.value = null
    clearDragCleanupTimer()
    detachWindowDragListeners()
    if (ownedDragToken === activeGlobalDragToken || ownedDragToken === 0) {
      activeGlobalDragToken += 1
      ownedDragToken = 0
      clearRuntimeDragState()
    } else {
      ownedDragToken = 0
    }
  }

  const scheduleDragCleanup = (delayMs: number = 150) => {
    clearDragCleanupTimer()
    const token = ownedDragToken
    const paths = runtime.draggingSongFilePaths
    dragCleanupTimer = setTimeout(() => {
      dragCleanupTimer = null
      if (
        (token > 0 && token === activeGlobalDragToken) ||
        runtime.draggingSongFilePaths === paths
      ) {
        endDragSongs()
      } else {
        isDragging.value = false
        dragData.value = null
        detachWindowDragListeners()
      }
    }, delayMs)
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      clearDragCleanupTimer()
      detachWindowDragListeners()
      if (ownedDragToken > 0 && ownedDragToken === activeGlobalDragToken) {
        endDragSongs()
      } else {
        isDragging.value = false
        dragData.value = null
        ownedDragToken = 0
      }
    })
  }

  /**
   * 处理拖拽到歌单的逻辑
   * @param targetSongListUUID - 目标歌单UUID
   * @param targetLibraryName - 目标库名称
   * @returns 被移动的歌曲文件路径数组
   */
  const handleDropToSongList = async (targetSongListUUID: string, _targetLibraryName: string) => {
    const paths = runtime.draggingSongFilePaths
    try {
      const selectedSongFilePaths = paths.length
        ? [...paths]
        : [...songsAreaState.selectedSongFilePath]
      const sourceMixtapeItemIds = normalizeUniqueStrings(runtime.dragSourceMixtapeItemIds)
      const sourceSongListUUID = runtime.dragSourceSongListUUID || songsAreaState.songListUUID

      if (!selectedSongFilePaths.length || !sourceSongListUUID) {
        return []
      }
      if (targetSongListUUID === sourceSongListUUID) {
        return []
      }

      const targetNode = libraryUtils.getLibraryTreeByUUID(targetSongListUUID)
      const sourceNode = libraryUtils.getLibraryTreeByUUID(sourceSongListUUID)
      const sourceSongsAreaState = resolveSourceSongsAreaState(sourceSongListUUID)
      const isSavedFilterSource = isSavedSongFilterUuid(sourceSongListUUID)
      const savedFilterSourceLibrary = isSavedFilterSource
        ? resolvePlaybackSavedFilterLibrary(
            runtime,
            sourceSongListUUID,
            runtime.draggingPrimarySong || sourceSongsAreaState.songInfoArr[0]
          )
        : null
      const orderedSongFilePaths = sortFilePathsByVisibleSongOrder(
        selectedSongFilePaths,
        sourceSongsAreaState.songInfoArr
      )
      const isSetTarget = targetNode?.type === 'setList'
      const isMixtapeTarget = targetNode?.type === 'mixtapeList'

      if (isSetTarget) {
        const primary = runtime.draggingPrimarySong
        const setSongs = primary?.setItemId
          ? runtime.draggingSetSongs?.length
            ? runtime.draggingSetSongs
            : [primary]
          : []
        if (
          isNeteasePlaylistUuid(sourceSongListUUID) ||
          sourceSongListUUID === NETEASE_DOWNLOADED_UUID
        ) {
          const songMap = new RendererFilePathMap(
            sourceSongsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
          )
          const songs = orderedSongFilePaths
            .map((filePath) => songMap.get(filePath))
            .filter((song): song is ISongInfo => !!song)
          if (songs.length === 0) return []
          await appendNeteaseSongsToSet({
            playlistUuid: targetSongListUUID,
            songs,
            originPlaylistUuid: sourceSongListUUID,
            originPathSnapshot:
              libraryUtils.buildDisplayPathByUuid(sourceSongListUUID) || '网易云音乐'
          })
          return []
        }
        const isDjSource =
          isRekordboxExternalPlaybackSource(sourceSongListUUID, null) ||
          isExternalDjPlaybackSource(sourceSongListUUID, runtime.externalLibraryDrag?.primarySong)
        if (isDjSource) {
          const selected = runtime.externalLibraryDrag?.selected
          if (!selected?.length) return []
          const originName =
            runtime.pioneerDeviceLibrary.selectedSourceName ||
            externalDjSourceName(sourceSongListUUID, selected[0]) ||
            'rekordbox'
          const items = selected.map((song) => ({
            song,
            originPathSnapshot: originName
          }))
          await appendExternalSongsToSet({ playlistUuid: targetSongListUUID, items })
          return []
        }
        // 录音库、外部播放列表、Mixtape 条目进入 Set 走托管复制，不动原处。
        if (
          sourceSongListUUID === RECORDING_LIBRARY_UUID ||
          sourceSongListUUID === EXTERNAL_PLAYLIST_UUID ||
          sourceNode?.type === 'mixtapeList' ||
          savedFilterSourceLibrary === 'MixtapeLibrary'
        ) {
          const songMap = new RendererFilePathMap(
            sourceSongsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
          )
          const defaultOriginPathSnapshot =
            sourceSongListUUID === RECORDING_LIBRARY_UUID
              ? t('songCart.origin.recording')
              : sourceSongListUUID === EXTERNAL_PLAYLIST_UUID
                ? t('library.externalPlaylist')
                : libraryUtils.buildDisplayPathByUuid(sourceSongListUUID)
          const items = orderedSongFilePaths
            .map((filePath) => songMap.get(filePath))
            .filter((song): song is ISongInfo => Boolean(song?.filePath))
            .map((song) => {
              const sourceUuid = String(song.savedFilterSourceUuid || '').trim()
              return {
                song,
                originPathSnapshot:
                  isSavedFilterSource && sourceUuid
                    ? libraryUtils.buildDisplayPathByUuid(sourceUuid)
                    : defaultOriginPathSnapshot
              }
            })
          if (!items.length) return []
          await appendExternalSongsToSet({ playlistUuid: targetSongListUUID, items })
          return []
        }
        if (isSavedFilterSource) {
          if (
            savedFilterSourceLibrary !== 'FilterLibrary' &&
            savedFilterSourceLibrary !== 'CuratedLibrary' &&
            savedFilterSourceLibrary !== 'SetLibrary'
          ) {
            return []
          }
          const songMap = new RendererFilePathMap(
            sourceSongsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
          )
          const selected = setSongs.length
            ? setSongs
            : orderedSongFilePaths
                .map((filePath) => songMap.get(filePath))
                .filter((song): song is ISongInfo => Boolean(song?.filePath))
          const songs = await chooseSetCueSongs(selected)
          if (!songs?.length) return []
          const neteaseSongs =
            savedFilterSourceLibrary === 'SetLibrary' ? songs.filter(isNeteaseStreamSong) : []
          const localSongs =
            savedFilterSourceLibrary === 'SetLibrary'
              ? songs.filter((song) => !isNeteaseStreamSong(song))
              : songs
          if (neteaseSongs.length > 0) {
            await appendNeteaseSongsToSet({
              playlistUuid: targetSongListUUID,
              cuesChosen: true,
              songs: neteaseSongs,
              originPlaylistUuid: String(neteaseSongs[0]?.savedFilterSourceUuid || ''),
              originPathSnapshot: '网易云音乐'
            })
          }
          if (localSongs.length > 0) {
            const items = localSongs.map((song) => {
              const sourceUuid = String(song.savedFilterSourceUuid || '').trim()
              return {
                filePath: song.filePath,
                originPlaylistUuid:
                  savedFilterSourceLibrary === 'SetLibrary' ? null : sourceUuid || null,
                originPathSnapshot: sourceUuid
                  ? libraryUtils.buildDisplayPathByUuid(sourceUuid)
                  : '',
                analysis: buildSongAnalysisSnapshot(song)
              }
            })
            await window.electron.ipcRenderer.invoke(
              'setList:append-items',
              toIpcCloneablePayload({ playlistUuid: targetSongListUUID, items })
            )
            try {
              emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
              emitter.emit('setList/itemsChanged', { uuids: [targetSongListUUID] })
            } catch {}
          }
          return []
        }
        if (!sourceNode || (sourceNode.type !== 'songList' && sourceNode.type !== 'setList')) {
          return []
        }
        const originPathSnapshot = libraryUtils.buildDisplayPathByUuid(sourceSongListUUID)
        const songMap = new RendererFilePathMap(
          sourceSongsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
        )
        const selected = setSongs.length
          ? setSongs
          : orderedSongFilePaths
              .map((filePath) =>
                primary && sameRendererFilePath(primary.filePath, filePath)
                  ? primary
                  : songMap.get(filePath)
              )
              .filter((song): song is ISongInfo => !!song)
        const songs = await chooseSetCueSongs(selected)
        if (!songs) return []
        const items = songs.map((song) => ({
          filePath: song.filePath,
          originPlaylistUuid: sourceNode.type === 'songList' ? sourceSongListUUID : null,
          originPathSnapshot,
          analysis: buildSongAnalysisSnapshot(song)
        }))
        if (items.length === 0) {
          return []
        }
        await window.electron.ipcRenderer.invoke(
          'setList:append-items',
          toIpcCloneablePayload({ playlistUuid: targetSongListUUID, items })
        )
        try {
          emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
          emitter.emit('setList/itemsChanged', { uuids: [targetSongListUUID] })
        } catch {}
        return []
      }

      if (isNeteasePlaylistUuid(sourceSongListUUID) && !isSetTarget) {
        try {
          emitter.emit('songsArea/clipboardHint', { message: t('netease.streamOnlyDragHint') })
        } catch {}
        return []
      }

      if (isMixtapeTarget) {
        const isDjSource =
          isRekordboxExternalPlaybackSource(sourceSongListUUID, null) ||
          isExternalDjPlaybackSource(sourceSongListUUID, runtime.externalLibraryDrag?.primarySong)
        // DJ、外部播放列表、网易云已下载进入 Mixtape：先复制到 vault，再追加。
        if (
          isDjSource ||
          sourceSongListUUID === EXTERNAL_PLAYLIST_UUID ||
          isNeteaseStoreCopyOnlySource(sourceSongListUUID)
        ) {
          const songMap = new RendererFilePathMap(
            sourceSongsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
          )
          const entries = isDjSource
            ? (runtime.externalLibraryDrag?.selected || [])
                .filter((song) => Boolean(song.filePath))
                .map((song) => ({ filePath: song.filePath, song }))
            : orderedSongFilePaths.map((filePath) => ({
                filePath,
                song: songMap.get(filePath)
              }))
          if (!entries.length) return []
          await appendDownloadedFilesToMixtape({
            playlistId: targetSongListUUID,
            originPathSnapshot: isDjSource
              ? runtime.pioneerDeviceLibrary.selectedSourceName || 'rekordbox'
              : sourceSongListUUID === EXTERNAL_PLAYLIST_UUID
                ? t('library.externalPlaylist')
                : t('songCart.origin.netease'),
            entries
          })
          return []
        }
        const canDirectAppendToMixtape =
          sourceSongListUUID === RECORDING_LIBRARY_UUID ||
          sourceNode?.type === 'songList' ||
          sourceNode?.type === 'setList' ||
          sourceNode?.type === 'mixtapeList' ||
          Boolean(savedFilterSourceLibrary)
        if (!canDirectAppendToMixtape) {
          return []
        }
        const defaultOriginPathSnapshot =
          sourceSongListUUID === RECORDING_LIBRARY_UUID
            ? t('songCart.origin.recording')
            : libraryUtils.buildDisplayPathByUuid(sourceSongListUUID)
        const resolveItemOrigin = (song?: ISongInfo | null) => {
          const itemSourceUuid =
            isSavedFilterSource && song?.savedFilterSourceUuid
              ? String(song.savedFilterSourceUuid).trim()
              : sourceSongListUUID
          const itemOriginSnapshot =
            isSavedFilterSource && itemSourceUuid !== sourceSongListUUID
              ? libraryUtils.buildDisplayPathByUuid(itemSourceUuid)
              : defaultOriginPathSnapshot
          return { itemSourceUuid, itemOriginSnapshot }
        }
        const songMap = new RendererFilePathMap(
          sourceSongsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
        )
        const mixtapeSongMap = new Map(
          sourceSongsAreaState.songInfoArr
            .filter(
              (song) => typeof song.mixtapeItemId === 'string' && song.mixtapeItemId.length > 0
            )
            .map((song) => [song.mixtapeItemId as string, song])
        )
        const itemsFromMixtapeIds = sourceMixtapeItemIds
          .map((itemId) => {
            const song = mixtapeSongMap.get(itemId)
            const filePath = song?.filePath || ''
            if (!song || !filePath) return null
            const { itemSourceUuid, itemOriginSnapshot } = resolveItemOrigin(song)
            return buildMixtapeDragSessionItem({
              song,
              filePath,
              originPathSnapshot: itemOriginSnapshot,
              sourceSongListUUID: itemSourceUuid,
              sourceItemId: itemId
            })
          })
          .filter((item): item is NonNullable<typeof item> => item !== null)
        const itemsFromMixtapePaths = normalizeUniqueStrings(selectedSongFilePaths)
          .map((filePath) => {
            const song = songMap.get(filePath)
            if (!song || !song.filePath) return null
            const { itemSourceUuid, itemOriginSnapshot } = resolveItemOrigin(song)
            return buildMixtapeDragSessionItem({
              song,
              filePath: song.filePath,
              originPathSnapshot: itemOriginSnapshot,
              sourceSongListUUID: itemSourceUuid,
              sourceItemId:
                typeof song.mixtapeItemId === 'string' && song.mixtapeItemId.trim()
                  ? song.mixtapeItemId.trim()
                  : undefined
            })
          })
          .filter((item): item is NonNullable<typeof item> => item !== null)
        const rawItems =
          sourceNode?.type === 'mixtapeList' || savedFilterSourceLibrary === 'MixtapeLibrary'
            ? itemsFromMixtapeIds.length > 0
              ? itemsFromMixtapeIds
              : itemsFromMixtapePaths
            : orderedSongFilePaths
                .map((filePath) => {
                  const song = songMap.get(filePath)
                  const { itemSourceUuid, itemOriginSnapshot } = resolveItemOrigin(song)
                  return buildMixtapeDragSessionItem({
                    song,
                    filePath,
                    originPathSnapshot: itemOriginSnapshot,
                    sourceSongListUUID: itemSourceUuid
                  })
                })
                .filter((item): item is NonNullable<typeof item> => item !== null)
        const items = rawItems.filter((item) => !isNoBpmMixtapeItem(item))
        const skippedNoBpm = rawItems.length - items.length
        if (items.length === 0) {
          emitNoBpmMixtapeHint(skippedNoBpm)
          return []
        }
        const result = (await window.electron.ipcRenderer.invoke('mixtape:append', {
          playlistId: targetSongListUUID,
          items
        })) as { inserted?: number; skippedNoBpm?: number } | null
        const inserted = Math.max(0, Number(result?.inserted || 0))
        const totalSkippedNoBpm = skippedNoBpm + Math.max(0, Number(result?.skippedNoBpm || 0))
        if (inserted <= 0 && totalSkippedNoBpm > 0) {
          emitNoBpmMixtapeHint(totalSkippedNoBpm)
          return []
        }
        try {
          if (inserted > 0) {
            emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
            if (totalSkippedNoBpm > 0) {
              emitter.emit('songsArea/clipboardHint', {
                message: t('mixtape.addedToMixtapeWithNoBpmSkipped', {
                  count: inserted,
                  skipped: totalSkippedNoBpm
                })
              })
            }
          }
        } catch {}
        // Mixtape 自动录制歌单目标始终为复制，不回传“移动”结果
        return []
      }

      // 获取目标路径，确保是纯字符串
      const targetDirPath = libraryUtils.findDirPathByUuid(targetSongListUUID)

      if (!targetDirPath) {
        return []
      }

      // 只有筛选库 / 精选库之间、外部播放列表与回收站恢复走移动；
      // 网易云已下载、Set、Mixtape、录音库、DJ 曲库一律复制，不动原处。
      const isDjCopySource =
        isRekordboxExternalPlaybackSource(sourceSongListUUID, null) ||
        isExternalDjPlaybackSource(sourceSongListUUID, runtime.externalLibraryDrag?.primarySong)
      const shouldCopyToSongList =
        isNeteaseStoreCopyOnlySource(sourceSongListUUID) ||
        sourceNode?.type === 'setList' ||
        sourceNode?.type === 'mixtapeList' ||
        savedFilterSourceLibrary === 'SetLibrary' ||
        savedFilterSourceLibrary === 'MixtapeLibrary' ||
        sourceSongListUUID === RECORDING_LIBRARY_UUID ||
        isDjCopySource

      if (shouldCopyToSongList) {
        const copySourceSongs = isDjCopySource
          ? runtime.externalLibraryDrag?.selected || []
          : sourceSongsAreaState.songInfoArr
        const copyPaths = isDjCopySource
          ? copySourceSongs.map((song) => song.filePath).filter(Boolean)
          : orderedSongFilePaths
        if (!copyPaths.length) return []
        const copiedPaths = (await window.electron.ipcRenderer.invoke(
          'moveSongsToDir',
          copyPaths,
          targetDirPath,
          {
            mode: 'copy',
            curatedArtistNames: copyPaths.map((filePath) => {
              const song = copySourceSongs.find((item) =>
                sameRendererFilePath(item.filePath, filePath)
              )
              return song?.artist || ''
            })
          }
        )) as string[]
        const sourceSongMap = new RendererFilePathMap(
          copySourceSongs.map((song) => [song.filePath, song] as const)
        )
        await copySongCueDefinitionsToTargets(
          copiedPaths.map((targetFilePath, index) => ({
            targetFilePath,
            sourceSong: sourceSongMap.get(copyPaths[index] || '')
          }))
        )
        try {
          emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
          emitter.emit('songsArea/clipboardHint', { action: 'copy' })
        } catch {}
        return []
      }

      const sourceSongMap = new RendererFilePathMap(
        sourceSongsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
      )
      const movableSongFilePaths = isSavedFilterSource
        ? orderedSongFilePaths.filter(
            (filePath) =>
              String(sourceSongMap.get(filePath)?.savedFilterSourceUuid || '').trim() !==
              targetSongListUUID
          )
        : orderedSongFilePaths
      if (!movableSongFilePaths.length) {
        return []
      }
      const moveTransaction = await prepareSongMove({
        sourceSongListUUID,
        sourceSongs: sourceSongsAreaState.songInfoArr,
        filePaths: movableSongFilePaths
      })
      let moveSummary: MoveSongsToDirSummary
      try {
        moveSummary = (await window.electron.ipcRenderer.invoke(
          'moveSongsToDir',
          movableSongFilePaths,
          targetDirPath,
          {
            returnSummary: true,
            curatedArtistNames: movableSongFilePaths.map((filePath) => {
              const song = sourceSongMap.get(filePath)
              return song?.artist || ''
            })
          }
        )) as MoveSongsToDirSummary
      } catch (error) {
        moveTransaction.restoreSourceList()
        throw error
      }
      if (sourceSongListUUID === EXTERNAL_PLAYLIST_UUID) {
        removeExternalPlaylistSongs(moveSummary.movedEntries.map((entry) => entry.sourcePath))
      }
      const movedSourcePathSet = new Set(
        moveSummary.movedEntries.map((item) => normalizePath(item.sourcePath))
      )
      const failedSourcePaths = movableSongFilePaths.filter(
        (filePath) => !movedSourcePathSet.has(normalizePath(filePath))
      )
      if (failedSourcePaths.length > 0) {
        moveTransaction.restoreSourceList(failedSourcePaths)
      }
      await copySongCueDefinitionsToTargets(
        moveSummary.movedEntries.map(({ sourcePath, targetPath }) => ({
          targetFilePath: targetPath,
          sourceSong: sourceSongMap.get(sourcePath)
        }))
      )

      // 广播：源/目标歌单内容发生变化（用于刷新数量）
      try {
        const affected = isSavedFilterSource
          ? Array.from(
              new Set([
                ...collectSavedFilterSourceUuids(
                  moveSummary.movedEntries
                    .map(({ sourcePath }) => sourceSongMap.get(sourcePath))
                    .filter((song): song is ISongInfo => Boolean(song))
                ),
                targetSongListUUID
              ])
            ).filter(Boolean)
          : [sourceSongListUUID, targetSongListUUID].filter(Boolean)
        emitter.emit('playlistContentChanged', { uuids: affected })
      } catch {}

      // 乐观移除已在文件移动前执行；保留该事件以同步未参与乐观更新的订阅方。
      try {
        const normalized = moveSummary.movedEntries.map(({ sourcePath }) =>
          normalizePath(sourcePath)
        )
        emitter.emit('songsRemoved', {
          listUUID: sourceSongListUUID,
          paths: normalized,
          preservePlaybackForRemovedPaths: true,
          resumeMainPlayerAfterPreviewStop: true
        })
      } catch {}

      if (failedSourcePaths.length > 0 || moveSummary.failed > 0) {
        throw new Error('moveSongsToDir incomplete')
      }

      return movableSongFilePaths
    } finally {
      if (runtime.draggingSongFilePaths === paths) endDragSongs()
    }
  }

  const draggedSongCount = computed(() => {
    return dragData.value?.songFilePaths.length || 0
  })

  return {
    isDragging,
    dragData,
    draggedSongCount,
    startDragSongs,
    endDragSongs,
    scheduleDragCleanup,
    handleDropToSongList
  }
}
