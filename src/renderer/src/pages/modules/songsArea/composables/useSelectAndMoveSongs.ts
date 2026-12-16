import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import confirm from '@renderer/components/confirmDialog'
import {
  getSavedFilterTrackKey,
  isSavedSongFilterUuid,
  useSavedSongFiltersStore
} from '@renderer/stores/savedSongFilters'
import {
  verifySavedFilterTracksForSet,
  verifySavedLocalTracks,
  verifySavedMixtapeTracks
} from './savedFilterTracks'
import {
  collectSavedFilterSourceUuids,
  resolveLocalSavedFilterLibrary
} from './savedFilterContextActions'
import { ref } from 'vue'
import { type ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { copySongCueDefinitionsToTargets } from '@renderer/utils/songCueTransfer'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import type { ISongInfo } from '../../../../../../types/globals'
import { type MoveSongsToDirSummary, useSongMoveTransaction } from './useSongMoveTransaction'
import {
  resolveLibraryTransferActionModeForSongList,
  type LibraryTransferActionMode
} from '@renderer/utils/libraryTransfer'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { RendererFilePathMap, RendererFilePathSet } from '@renderer/utils/filePathComparison'
import {
  appendNeteaseSongsToSet,
  mapNeteaseSongsToLocalFiles
} from '@renderer/utils/neteaseLocalFiles'
import { copyNeteaseSongsToLibrary } from '@renderer/utils/neteaseActions'
import { NETEASE_DOWNLOADED_UUID, isNeteasePlaylistUuid } from '@shared/netease'

export type MoveSongsLibraryName =
  'CuratedLibrary' | 'FilterLibrary' | 'SetLibrary' | 'MixtapeLibrary'

interface UseSelectAndMoveSongsParams {
  songsAreaState: ISongsAreaPaneRuntimeState
}

type MoveSongsConfirmOptions = {
  preservePlaybackForRemovedPaths?: boolean
  resumeMainPlayerAfterPreviewStop?: boolean
}

type MixtapeAppendResult = {
  inserted?: number
  skippedNoBpm?: number
}

export function useSelectAndMoveSongs(params: UseSelectAndMoveSongsParams) {
  const { songsAreaState } = params
  const runtime = useRuntimeStore()
  const savedFilters = useSavedSongFiltersStore()
  const normalizePath = (value: string) =>
    normalizeFilePathForComparison(
      value,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )
  const { prepareSongMove } = useSongMoveTransaction()
  const normalizeUniqueStrings = (values: unknown[]): string[] =>
    Array.from(
      new Set(
        values
          .filter((value) => typeof value === 'string')
          .map((value) => String(value).trim())
          .filter(Boolean)
      )
    )
  const sortFilePathsByVisibleSongOrder = (filePaths: string[]) => {
    const normalizedSet = new RendererFilePathSet(normalizeUniqueStrings(filePaths))
    if (normalizedSet.size <= 1) return [...normalizedSet]
    const ordered = songsAreaState.songInfoArr
      .map((song) => String(song.filePath || '').trim())
      .filter((filePath) => normalizedSet.has(filePath))
    if (ordered.length === normalizedSet.size) return ordered
    const seen = new RendererFilePathSet(ordered)
    return [...ordered, ...[...normalizedSet].filter((filePath) => !seen.has(filePath))]
  }
  const resolveFileNameAndFormat = (filePath: string) => {
    const baseName =
      String(filePath || '')
        .split(/[/\\]/)
        .pop() || ''
    const parts = baseName.split('.')
    const ext = parts.length > 1 ? parts.pop() || '' : ''
    const fileFormat = ext ? ext.toUpperCase() : ''
    return { fileName: baseName, fileFormat }
  }
  const buildSongSnapshot = (filePath: string, song?: ISongInfo | null) => {
    const meta = resolveFileNameAndFormat(filePath)
    return {
      filePath,
      fileName: song?.fileName || meta.fileName,
      fileFormat: song?.fileFormat || meta.fileFormat,
      cover: null,
      title: song?.title ?? meta.fileName,
      artist: song?.artist,
      album: song?.album,
      duration: song?.duration ?? '',
      comment: song?.comment,
      genre: song?.genre,
      label: song?.label,
      bitrate: song?.bitrate,
      container: song?.container,
      key: song?.key,
      keyAnalysisAlgorithmVersion: song?.keyAnalysisAlgorithmVersion,
      originalKey: song?.key,
      originalBpm: song?.bpm,
      energyScore: song?.energyScore,
      energyAlgorithmVersion: song?.energyAlgorithmVersion,
      energyAnalysis: song?.energyAnalysis,
      hotCues: Array.isArray(song?.hotCues) ? song.hotCues.map((cue) => ({ ...cue })) : [],
      memoryCues: Array.isArray(song?.memoryCues) ? song.memoryCues.map((cue) => ({ ...cue })) : []
    }
  }
  const buildSongAnalysisSnapshot = (song?: ISongInfo | null) => ({
    key: song?.key,
    keyAnalysisAlgorithmVersion: song?.keyAnalysisAlgorithmVersion,
    energyScore: song?.energyScore,
    energyAlgorithmVersion: song?.energyAlgorithmVersion,
    energyAnalysis: song?.energyAnalysis,
    hotCues: Array.isArray(song?.hotCues) ? song.hotCues.map((cue) => ({ ...cue })) : [],
    memoryCues: Array.isArray(song?.memoryCues) ? song.memoryCues.map((cue) => ({ ...cue })) : []
  })
  const isNoBpmSong = (song?: ISongInfo | null) => song?.beatGridStatus === 'no-bpm'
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

  const isDialogVisible = ref(false)
  const targetLibraryName = ref<MoveSongsLibraryName | ''>('')
  const dialogActionMode = ref<LibraryTransferActionMode>('move')

  const captureSelection = () => ({
    uuid: songsAreaState.songListUUID,
    keys: new Set(songsAreaState.selectedSongFilePath)
  })
  const selectionMatches = (saved: ReturnType<typeof captureSelection>) =>
    songsAreaState.songListUUID === saved.uuid &&
    songsAreaState.selectedSongFilePath.length === saved.keys.size &&
    songsAreaState.selectedSongFilePath.every((key) => saved.keys.has(key))
  let dialogSelection: ReturnType<typeof captureSelection> | null = null

  const resolveDefaultActionModeForSongList = (songListUUID: string): LibraryTransferActionMode => {
    if (isSavedSongFilterUuid(songListUUID)) {
      const sourceLibrary = resolveLocalSavedFilterLibrary(
        savedFilters.get(runtime.libraryTree.uuid, songListUUID)?.sourceLibrary
      )
      return sourceLibrary === 'SetLibrary' || sourceLibrary === 'MixtapeLibrary' ? 'copy' : 'move'
    }
    return resolveLibraryTransferActionModeForSongList(songListUUID)
  }

  const initiateMoveSongs = async (
    libraryName: MoveSongsLibraryName,
    actionMode?: LibraryTransferActionMode
  ) => {
    dialogSelection = null
    const selection = captureSelection()
    targetLibraryName.value = libraryName
    dialogActionMode.value =
      actionMode ?? resolveDefaultActionModeForSongList(songsAreaState.songListUUID)
    const sourceSongListUUID = songsAreaState.songListUUID
    const isNeteaseSource =
      isNeteasePlaylistUuid(sourceSongListUUID) || sourceSongListUUID === NETEASE_DOWNLOADED_UUID
    if (isNeteaseSource && (libraryName === 'FilterLibrary' || libraryName === 'CuratedLibrary')) {
      const selectedKeys = normalizeUniqueStrings(songsAreaState.selectedSongFilePath)
      const sourceNode = libraryUtils.getLibraryTreeByUUID(sourceSongListUUID)
      const songs = resolveSelectedSongsByRowKey(selectedKeys, sourceNode?.type)
      if (songs.length === 0) return
      const copied = await copyNeteaseSongsToLibrary({
        songs,
        sourcePlaylistUuid: sourceSongListUUID,
        libraryName
      })
      if (copied && selectionMatches(selection)) songsAreaState.selectedSongFilePath.length = 0
      return
    }
    dialogSelection = selection
    isDialogVisible.value = true
  }

  const resolveSourceRowKey = (
    sourceNodeType: string | undefined,
    song: ISongInfo,
    isSavedFilter = false
  ) => {
    if (isSavedFilter) return getSavedFilterTrackKey(song)
    if (sourceNodeType === 'mixtapeList' && song.mixtapeItemId) return song.mixtapeItemId
    return song.setItemId || song.filePath
  }

  const resolveSelectedSongsByRowKey = (
    selectedKeys: string[],
    sourceNodeType?: string,
    isSavedFilter = false
  ) => {
    const songByKey = new Map<string, ISongInfo>()
    const songByPath = new RendererFilePathMap<ISongInfo>()
    for (const song of songsAreaState.songInfoArr) {
      const rowKey = resolveSourceRowKey(sourceNodeType, song, isSavedFilter)
      if (rowKey) songByKey.set(rowKey, song)
      if (song.filePath && !songByPath.has(song.filePath)) {
        songByPath.set(song.filePath, song)
      }
    }
    return selectedKeys
      .map((key) => songByKey.get(key) || songByPath.get(key))
      .filter((song): song is ISongInfo => !!song?.filePath)
  }

  /**
   * Handles the confirmation from the select song list dialog.
   * Moves selected songs to the chosen directory and updates the store.
   * @param targetSongListUUID - The UUID of the target song list.
   */
  const handleMoveSongsConfirm = async (
    targetSongListUUID: string,
    options: MoveSongsConfirmOptions = {}
  ) => {
    isDialogVisible.value = false
    const selection = dialogSelection
    dialogSelection = null
    if (!selection || !selectionMatches(selection)) return
    const clearSelection = () => {
      if (selectionMatches(selection)) songsAreaState.selectedSongFilePath.length = 0
    }
    const sourceSongListUUID = songsAreaState.songListUUID
    const sourceActionMode = dialogActionMode.value
    const selectedPaths = sortFilePathsByVisibleSongOrder([...selection.keys])
    const songMap = new RendererFilePathMap(
      songsAreaState.songInfoArr.map((song) => [song.filePath, song] as const)
    )
    if (!selectedPaths.length) return

    const targetNode = libraryUtils.getLibraryTreeByUUID(targetSongListUUID)
    const sourceNode = libraryUtils.getLibraryTreeByUUID(sourceSongListUUID)
    const isSetTarget = targetNode?.type === 'setList' || targetLibraryName.value === 'SetLibrary'
    const isSavedFilter = isSavedSongFilterUuid(sourceSongListUUID)
    const savedFilterLibrary = isSavedFilter
      ? resolveLocalSavedFilterLibrary(
          savedFilters.get(runtime.libraryTree.uuid, sourceSongListUUID)?.sourceLibrary
        )
      : null
    if (isSavedFilter && !savedFilterLibrary) return
    if (isSavedFilter && targetNode?.type === 'mixtapeList') {
      const selectedKeys = new Set(normalizeUniqueStrings(songsAreaState.selectedSongFilePath))
      const selected = songsAreaState.songInfoArr.filter((song) =>
        selectedKeys.has(getSavedFilterTrackKey(song))
      )
      const isMixtapeSavedFilter = savedFilterLibrary === 'MixtapeLibrary'
      const tracks =
        selected.length === selectedKeys.size
          ? await (
              isMixtapeSavedFilter
                ? verifySavedMixtapeTracks(selected)
                : verifySavedFilterTracksForSet(selected)
            ).catch(() => [])
          : []
      if (songsAreaState.songListUUID !== sourceSongListUUID) return
      const showReuseError = () =>
        confirm({
          title: t('common.error'),
          content: [
            t(isMixtapeSavedFilter ? 'savedFilters.mixtapeReuseFailed' : 'savedFilters.addFailed')
          ],
          confirmShow: false
        })
      if (!tracks.length) {
        await showReuseError()
        return
      }
      const rawItems = tracks.map((song) => ({
        filePath: song.filePath,
        originPlaylistUuid: isMixtapeSavedFilter
          ? song.mixtapeOriginPlaylistUuid
          : song.savedFilterSourceUuid,
        originPathSnapshot: isMixtapeSavedFilter
          ? song.mixtapeOriginPathSnapshot
          : song.originalPlaylistPath ||
            libraryUtils.buildDisplayPathByUuid(song.savedFilterSourceUuid || ''),
        info: buildSongSnapshot(song.filePath, song)
      }))
      const items = isMixtapeSavedFilter
        ? rawItems
        : rawItems.filter((item) => !isNoBpmSong(item.info))
      const skippedLocalNoBpm = rawItems.length - items.length
      if (!items.length) {
        emitNoBpmMixtapeHint(skippedLocalNoBpm)
        return
      }
      const result = (await window.electron.ipcRenderer
        .invoke('mixtape:append', toIpcCloneablePayload({ playlistId: targetSongListUUID, items }))
        .catch(() => null)) as MixtapeAppendResult | null
      const inserted = result?.inserted ?? 0
      const skipped = skippedLocalNoBpm + (result?.skippedNoBpm ?? 0)
      if (!inserted) {
        if (skipped) emitNoBpmMixtapeHint(skipped)
        else await showReuseError()
        return
      }
      if (songsAreaState.songListUUID === sourceSongListUUID) clearSelection()
      emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
      emitter.emit('songsArea/clipboardHint', {
        message: skipped
          ? t('mixtape.addedToMixtapeWithNoBpmSkipped', { count: inserted, skipped })
          : t('mixtape.addedToMixtape', { count: inserted })
      })
      return
    }
    if (
      sourceActionMode === 'move' &&
      targetSongListUUID === songsAreaState.songListUUID &&
      !isSetTarget
    ) {
      // Moving to the same list, do nothing.
      return
    }
    if (isSetTarget) {
      if (
        isNeteasePlaylistUuid(sourceSongListUUID) ||
        sourceSongListUUID === NETEASE_DOWNLOADED_UUID
      ) {
        if (targetNode?.type !== 'setList') return
        const selectedKeys = normalizeUniqueStrings(songsAreaState.selectedSongFilePath)
        const songs = resolveSelectedSongsByRowKey(selectedKeys, sourceNode?.type)
        if (songs.length === 0) return
        await appendNeteaseSongsToSet({
          playlistUuid: targetSongListUUID,
          songs,
          originPlaylistUuid: sourceSongListUUID,
          originPathSnapshot: sourceNode
            ? libraryUtils.buildDisplayPathByUuid(sourceSongListUUID)
            : '网易云音乐'
        })
        clearSelection()
        return
      }
      if (
        targetNode?.type !== 'setList' ||
        (sourceNode &&
          sourceNode.type !== 'songList' &&
          sourceNode.type !== 'mixtapeList' &&
          sourceNode.type !== 'setList')
      ) {
        return
      }
      const selectedKeys = normalizeUniqueStrings(songsAreaState.selectedSongFilePath)
      const originPathSnapshot = sourceNode
        ? libraryUtils.buildDisplayPathByUuid(sourceSongListUUID)
        : ''
      const showSavedFilterAddError = () =>
        confirm({
          title: t('common.error'),
          content: [t('savedFilters.addFailed')],
          confirmShow: false
        })
      const selectedSongs = resolveSelectedSongsByRowKey(
        selectedKeys,
        sourceNode?.type,
        isSavedFilter
      )
      if (isSavedFilter && selectedSongs.length !== selectedKeys.length) {
        await showSavedFilterAddError()
        return
      }
      const tracks = isSavedFilter
        ? await (
            savedFilterLibrary === 'MixtapeLibrary'
              ? verifySavedMixtapeTracks(selectedSongs)
              : verifySavedFilterTracksForSet(selectedSongs)
          ).catch(() => [])
        : selectedSongs
      if (isSavedFilter && songsAreaState.songListUUID !== sourceSongListUUID) return
      if (tracks.length === 0) {
        if (isSavedFilter) await showSavedFilterAddError()
        return
      }
      const items = tracks.map((song) => ({
        filePath: song.filePath,
        originPlaylistUuid: isSavedFilter ? song.savedFilterSourceUuid : sourceSongListUUID,
        originPathSnapshot: isSavedFilter ? song.originalPlaylistPath : originPathSnapshot,
        analysis: buildSongAnalysisSnapshot(song)
      }))
      const inserted = await window.electron.ipcRenderer.invoke(
        'setList:append-items',
        toIpcCloneablePayload({ playlistUuid: targetSongListUUID, items })
      )
      if (isSavedFilter && (!Array.isArray(inserted) || inserted.length !== items.length)) {
        await showSavedFilterAddError()
        return
      }
      if (songsAreaState.songListUUID === sourceSongListUUID) clearSelection()
      try {
        emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
        emitter.emit('setList/itemsChanged', { uuids: [targetSongListUUID] })
        emitter.emit('songsArea/clipboardHint', {
          message: t('library.addToSet')
        })
      } catch {}
      return
    }
    const isNeteaseSource =
      isNeteasePlaylistUuid(sourceSongListUUID) || sourceSongListUUID === NETEASE_DOWNLOADED_UUID
    const isMixtapeTarget =
      targetNode?.type === 'mixtapeList' || targetLibraryName.value === 'MixtapeLibrary'
    if (isMixtapeTarget) {
      if (
        !sourceNode ||
        (sourceNode.type !== 'songList' &&
          sourceNode.type !== 'mixtapeList' &&
          sourceNode.type !== 'setList')
      ) {
        return
      }
      const originPathSnapshot = libraryUtils.buildDisplayPathByUuid(sourceSongListUUID)
      // 网易云歌单里的行只有试听流地址，混音库只认绝对路径：
      // 先落成 `.store/` 真实文件，再按普通曲目追加（BPM 由 mixtape:append 自己补）。
      if (isNeteaseSource) {
        const sourceSongs = resolveSelectedSongsByRowKey(
          normalizeUniqueStrings(songsAreaState.selectedSongFilePath),
          sourceNode.type
        )
        const localSongs = await mapNeteaseSongsToLocalFiles(sourceSongs)
        if (localSongs.length === 0) return
        const items = localSongs.map((song) => ({
          filePath: song.filePath,
          originPlaylistUuid: sourceSongListUUID,
          originPathSnapshot,
          info: buildSongSnapshot(song.filePath, song)
        }))
        const result = (await window.electron.ipcRenderer.invoke(
          'mixtape:append',
          toIpcCloneablePayload({ playlistId: targetSongListUUID, items })
        )) as MixtapeAppendResult | null
        const inserted = Math.max(0, Number(result?.inserted || 0))
        const skippedNoBpm = Math.max(0, Number(result?.skippedNoBpm || 0))
        if (inserted <= 0) {
          emitNoBpmMixtapeHint(skippedNoBpm)
          return
        }
        clearSelection()
        try {
          emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
          emitter.emit('songsArea/clipboardHint', {
            message:
              skippedNoBpm > 0
                ? t('mixtape.addedToMixtapeWithNoBpmSkipped', {
                    count: inserted,
                    skipped: skippedNoBpm
                  })
                : t('mixtape.addedToMixtape', { count: inserted })
          })
        } catch {}
        return
      }
      const selectedSourceSongs = resolveSelectedSongsByRowKey(
        normalizeUniqueStrings(selectedPaths),
        sourceNode.type
      )
      const mixtapeSongMap = new Map(
        songsAreaState.songInfoArr
          .filter((song) => typeof song.mixtapeItemId === 'string' && song.mixtapeItemId.length > 0)
          .map((song) => [song.mixtapeItemId as string, song])
      )
      const itemsFromMixtapeIds = normalizeUniqueStrings(selectedPaths)
        .map((itemId) => {
          const song = mixtapeSongMap.get(itemId)
          const filePath = song?.filePath || ''
          if (!song || !filePath) return null
          return {
            filePath,
            originPlaylistUuid: sourceSongListUUID,
            originPathSnapshot,
            info: buildSongSnapshot(filePath, song),
            sourcePlaylistId: sourceSongListUUID,
            sourceItemId: itemId
          }
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
      const itemsFromMixtapePaths = normalizeUniqueStrings(selectedPaths)
        .map((filePath) => {
          const song = songMap.get(filePath)
          if (!song || !song.filePath) return null
          return {
            filePath: song.filePath,
            originPlaylistUuid: sourceSongListUUID,
            originPathSnapshot,
            info: buildSongSnapshot(song.filePath, song),
            sourcePlaylistId: sourceSongListUUID,
            sourceItemId:
              typeof song.mixtapeItemId === 'string' && song.mixtapeItemId.trim()
                ? song.mixtapeItemId.trim()
                : undefined
          }
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
      const rawItems =
        sourceNode.type === 'mixtapeList'
          ? itemsFromMixtapeIds.length > 0
            ? itemsFromMixtapeIds
            : itemsFromMixtapePaths
          : sourceNode.type === 'setList'
            ? selectedSourceSongs.map((song) => ({
                filePath: song.filePath,
                originPlaylistUuid: sourceSongListUUID,
                originPathSnapshot,
                info: buildSongSnapshot(song.filePath, song)
              }))
            : normalizeUniqueStrings(selectedPaths).map((filePath: string) => ({
                filePath,
                originPlaylistUuid: sourceSongListUUID,
                originPathSnapshot,
                info: buildSongSnapshot(filePath, songMap.get(filePath))
              }))
      const items = rawItems.filter((item) => !isNoBpmSong(item.info))
      const skippedNoBpm = rawItems.length - items.length
      if (items.length === 0) {
        emitNoBpmMixtapeHint(skippedNoBpm)
        return
      }
      const result = (await window.electron.ipcRenderer.invoke(
        'mixtape:append',
        toIpcCloneablePayload({ playlistId: targetSongListUUID, items })
      )) as MixtapeAppendResult | null
      const totalSkippedNoBpm = skippedNoBpm + Math.max(0, Number(result?.skippedNoBpm || 0))
      const inserted = Math.max(0, Number(result?.inserted || 0))
      if (inserted <= 0 && totalSkippedNoBpm > 0) {
        emitNoBpmMixtapeHint(totalSkippedNoBpm)
      }
      if (inserted <= 0) return
      clearSelection()
      try {
        emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
        emitter.emit('songsArea/clipboardHint', {
          message:
            totalSkippedNoBpm > 0
              ? t('mixtape.addedToMixtapeWithNoBpmSkipped', {
                  count: inserted,
                  skipped: totalSkippedNoBpm
                })
              : t('mixtape.addedToMixtape', { count: inserted })
        })
      } catch {}
      return
    }

    if (sourceActionMode === 'copy') {
      let selectedSourceSongs = resolveSelectedSongsByRowKey(
        normalizeUniqueStrings(isSavedFilter ? [...selection.keys] : selectedPaths),
        sourceNode?.type,
        isSavedFilter
      )
      if (isSavedFilter) {
        const verified = await (
          savedFilterLibrary === 'MixtapeLibrary'
            ? verifySavedMixtapeTracks(selectedSourceSongs)
            : savedFilterLibrary === 'SetLibrary'
              ? verifySavedFilterTracksForSet(selectedSourceSongs)
              : verifySavedLocalTracks(selectedSourceSongs)
        ).catch(() => [])
        if (songsAreaState.songListUUID !== sourceSongListUUID) return
        const uniqueByPath = new RendererFilePathMap<ISongInfo>()
        for (const song of verified) {
          if (!uniqueByPath.has(song.filePath)) uniqueByPath.set(song.filePath, song)
        }
        selectedSourceSongs = [...uniqueByPath.values()]
      }
      let selectedSourceItems = selectedSourceSongs.map((song) => ({
        filePath: song.filePath,
        song
      }))
      // 网易云来源只复制不移动；复制前先落成本地文件，不能把试听地址交给文件系统。
      if (isNeteaseSource) {
        const localSongs = await mapNeteaseSongsToLocalFiles(
          selectedSourceItems.map((item) => item.song)
        )
        selectedSourceItems = localSongs.map((song) => ({ filePath: song.filePath, song }))
      }
      if (!selectedSourceItems.length) return

      const targetDirPath = libraryUtils.findDirPathByUuid(targetSongListUUID)
      if (!targetDirPath) return

      const copiedPaths = (await window.electron.ipcRenderer.invoke(
        'moveSongsToDir',
        selectedSourceItems.map((item) => item.filePath),
        targetDirPath,
        {
          mode: 'copy',
          curatedArtistNames: selectedSourceItems.map((item) => item.song.artist || '')
        }
      )) as string[]
      await copySongCueDefinitionsToTargets(
        copiedPaths.map((targetFilePath, index) => ({
          targetFilePath,
          sourceSong: selectedSourceItems[index]?.song
        }))
      )

      clearSelection()
      try {
        emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
        emitter.emit('songsArea/clipboardHint', { action: 'copy' })
      } catch {}
      return
    }

    let pathsToMove = selectedPaths
    let movedSavedFilterSongsByPath: RendererFilePathMap<ISongInfo> | null = null
    if (isSavedFilter) {
      if (savedFilterLibrary !== 'FilterLibrary' && savedFilterLibrary !== 'CuratedLibrary') return
      const selectedSongs = resolveSelectedSongsByRowKey(
        normalizeUniqueStrings([...selection.keys]),
        undefined,
        true
      )
      const verified = await verifySavedLocalTracks(selectedSongs).catch(() => [])
      if (songsAreaState.songListUUID !== sourceSongListUUID) return
      const eligible = verified.filter((song) => song.savedFilterSourceUuid !== targetSongListUUID)
      if (!eligible.length) {
        clearSelection()
        return
      }
      movedSavedFilterSongsByPath = new RendererFilePathMap(
        eligible.map((song) => [song.filePath, song] as const)
      )
      pathsToMove = sortFilePathsByVisibleSongOrder(eligible.map((song) => song.filePath))
    }

    const targetDirPath = libraryUtils.findDirPathByUuid(targetSongListUUID)
    if (!targetDirPath) {
      console.error(
        `[useSelectAndMoveSongs] moveSelectedSongsToPlaylist: 未找到目标目录路径: ${targetSongListUUID}`
      )
      return
    }
    const songsSnapshotBeforeMove = [...songsAreaState.songInfoArr]
    const selectionBeforeMove = [...songsAreaState.selectedSongFilePath]

    const moveTransaction = await prepareSongMove({
      sourceSongListUUID,
      sourceSongs: songsSnapshotBeforeMove,
      filePaths: pathsToMove
    })
    let moveSummary: MoveSongsToDirSummary
    try {
      moveSummary = (await window.electron.ipcRenderer.invoke(
        'moveSongsToDir',
        pathsToMove,
        targetDirPath,
        {
          returnSummary: true,
          curatedArtistNames: pathsToMove.map(
            (filePath: string) => songMap.get(filePath)?.artist || ''
          )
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
    const failedSourcePaths = pathsToMove.filter(
      (filePath) => !movedSourcePathSet.has(normalizePath(filePath))
    )
    if (failedSourcePaths.length > 0) {
      moveTransaction.restoreSourceList(failedSourcePaths)
    }
    await copySongCueDefinitionsToTargets(
      moveSummary.movedEntries.map(({ sourcePath, targetPath }) => ({
        targetFilePath: targetPath,
        sourceSong: songMap.get(sourcePath)
      }))
    )

    const firstMovedIndex = songsSnapshotBeforeMove.findIndex((song) =>
      movedSourcePathSet.has(normalizePath(song.filePath))
    )
    const remainingAfterMove = songsSnapshotBeforeMove.filter(
      (song) => !movedSourcePathSet.has(normalizePath(song.filePath))
    )
    const selectionUnchanged =
      songsAreaState.selectedSongFilePath.length === 0 ||
      (songsAreaState.selectedSongFilePath.length === selectionBeforeMove.length &&
        songsAreaState.selectedSongFilePath.every((key, idx) => key === selectionBeforeMove[idx]))

    // 不在此处直接修改 original 或 runtime.songsArea.songInfoArr，
    // 统一通过全局事件在 songsArea.vue 中处理，避免与排序/筛选链路竞态。
    if (selectionUnchanged) {
      clearSelection() // 清空选择
    }

    // 通知全局，保证 songsArea 与其他视图收到统一的移除事件
    emitter.emit('songsRemoved', {
      listUUID: sourceSongListUUID,
      paths: moveSummary.movedEntries.map(({ sourcePath }) => sourcePath),
      preservePlaybackForRemovedPaths: options.preservePlaybackForRemovedPaths,
      resumeMainPlayerAfterPreviewStop: options.resumeMainPlayerAfterPreviewStop
    })

    if (
      selectionUnchanged &&
      songsAreaState.songListUUID === sourceSongListUUID &&
      firstMovedIndex >= 0 &&
      remainingAfterMove.length > 0
    ) {
      const nextSong = remainingAfterMove[Math.min(firstMovedIndex, remainingAfterMove.length - 1)]
      const nextKey =
        isSavedFilter && nextSong
          ? getSavedFilterTrackKey(nextSong)
          : nextSong?.setItemId || nextSong?.filePath
      if (nextKey) {
        songsAreaState.selectedSongFilePath.splice(
          0,
          songsAreaState.selectedSongFilePath.length,
          nextKey
        )
      }
    }

    // 同步通知源/目标歌单数量刷新
    try {
      const affected = isSavedFilter
        ? Array.from(
            new Set([
              ...collectSavedFilterSourceUuids(
                moveSummary.movedEntries
                  .map(({ sourcePath }) => movedSavedFilterSongsByPath?.get(sourcePath))
                  .filter((song): song is ISongInfo => Boolean(song))
              ),
              targetSongListUUID
            ])
          ).filter(Boolean)
        : [sourceSongListUUID, targetSongListUUID].filter(Boolean)
      emitter.emit('playlistContentChanged', { uuids: affected })
    } catch {}

    if (failedSourcePaths.length > 0 || moveSummary.failed > 0) {
      throw new Error('moveSongsToDir incomplete')
    }
  }

  const handleDialogCancel = () => {
    dialogSelection = null
    isDialogVisible.value = false
  }

  return {
    isDialogVisible, // To be bound to v-if or v-model of the dialog component
    targetLibraryName, // To be passed as a prop to the dialog component
    dialogActionMode,
    initiateMoveSongs, // To be called by the parent component to start the process
    handleMoveSongsConfirm, // To be called by the dialog component on confirm event
    handleDialogCancel // To be called by the dialog component on cancel event
  }
}
