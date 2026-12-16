import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { ref } from 'vue'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import type { ISongInfo } from 'src/types/globals'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { buildPlayerSongSnapshot } from '@renderer/pages/modules/songPlayer/playerSongSnapshot'
import { copySongCueDefinitionsToTargets } from '@renderer/utils/songCueTransfer'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import {
  playbackTransferOrigin,
  resolveLibraryTransferActionModeForPlayback,
  type LibraryTransferActionMode
} from '@renderer/utils/libraryTransfer'

export type HorizontalBrowseDeckMoveTargetLibrary =
  'CuratedLibrary' | 'FilterLibrary' | 'MixtapeLibrary'

type UseHorizontalBrowseDeckMoveParams = {
  getDeckSong: (deck: HorizontalBrowseDeckKey) => ISongInfo | null
  setDeckSong: (deck: HorizontalBrowseDeckKey, song: ISongInfo | null) => void
  onDeckSongMoved?: (
    deck: HorizontalBrowseDeckKey,
    nextSong: ISongInfo,
    targetSongListUUID: string
  ) => Promise<void> | void
}

type MixtapeAppendResult = {
  inserted?: number
  skippedNoBpm?: number
}

const normalizePath = (value: string | null | undefined) => rendererFilePathKey(String(value || ''))

const resolveFileNameAndFormat = (filePath: string) => {
  const baseName =
    String(filePath || '')
      .split(/[/\\]/)
      .pop() || ''
  const parts = baseName.split('.')
  const ext = parts.length > 1 ? parts.pop() || '' : ''
  return {
    fileName: baseName,
    fileFormat: ext ? ext.toUpperCase() : ''
  }
}

const isNoBpmSong = (song?: ISongInfo | null) => song?.beatGridStatus === 'no-bpm'

const buildMovedDeckSong = (song: ISongInfo, nextFilePath: string): ISongInfo => {
  const meta = resolveFileNameAndFormat(nextFilePath)
  return {
    ...song,
    filePath: nextFilePath,
    fileName: meta.fileName,
    fileFormat: meta.fileFormat,
    externalAnalyzePath: null,
    externalWaveformRootPath: null,
    externalSourceKind: null,
    pioneerCoverPath: null,
    pioneerAnalyzePath: null,
    pioneerDeviceRootPath: null
  }
}

export const useHorizontalBrowseDeckMove = (params: UseHorizontalBrowseDeckMoveParams) => {
  const runtime = useRuntimeStore()
  const selectSongListDialogVisible = ref(false)
  const selectSongListDialogTargetLibraryName = ref<HorizontalBrowseDeckMoveTargetLibrary | ''>('')
  const selectSongListDialogActionMode = ref<LibraryTransferActionMode>('move')
  let pendingTrack: { deck: HorizontalBrowseDeckKey; filePath: string; source: string } | null =
    null
  const deckSource = (deck: HorizontalBrowseDeckKey) =>
    runtime.horizontalBrowseDecks[`${deck}SongListUUID`]

  const getDeckSong = (deck: HorizontalBrowseDeckKey) => params.getDeckSong(deck)
  const setDeckSong = (deck: HorizontalBrowseDeckKey, song: ISongInfo | null) =>
    params.setDeckSong(deck, song)

  const clearPendingState = () => {
    selectSongListDialogVisible.value = false
    selectSongListDialogTargetLibraryName.value = ''
    pendingTrack = null
  }

  const isDeckSongReadOnly = (deck: HorizontalBrowseDeckKey) => {
    const song = getDeckSong(deck)
    if (!song) return false
    if (resolveLibraryTransferActionModeForPlayback(deckSource(deck), song) === 'copy') return true
    if (song.mixtapeItemId) return true
    const currentSongsAreaListUuid = runtime.songsArea.songListUUID
    const currentSongsAreaNode = libraryUtils.getLibraryTreeByUUID(currentSongsAreaListUuid)
    const currentSongsAreaContainsSong = runtime.songsArea.songInfoArr.some(
      (item) => normalizePath(item.filePath) === normalizePath(song.filePath)
    )
    return Boolean(currentSongsAreaContainsSong && currentSongsAreaNode?.type === 'mixtapeList')
  }

  const openDeckMoveDialog = (
    deck: HorizontalBrowseDeckKey,
    libraryName: HorizontalBrowseDeckMoveTargetLibrary,
    actionMode?: LibraryTransferActionMode
  ) => {
    const song = getDeckSong(deck)
    if (!song?.filePath) return
    pendingTrack = { deck, filePath: song.filePath, source: deckSource(deck) }
    selectSongListDialogTargetLibraryName.value = libraryName
    selectSongListDialogActionMode.value =
      actionMode === 'copy' || isDeckSongReadOnly(deck) ? 'copy' : 'move'
    selectSongListDialogVisible.value = true
  }

  const handleDeckMoveSong = async (targetSongListUUID: string) => {
    const target = pendingTrack
    const targetLibraryName = selectSongListDialogTargetLibraryName.value
    const actionMode = selectSongListDialogActionMode.value
    clearPendingState()

    if (!target || !targetSongListUUID || !targetLibraryName) return
    const { deck } = target
    const stillLoaded = () =>
      normalizePath(getDeckSong(deck)?.filePath) === normalizePath(target.filePath) &&
      deckSource(deck) === target.source
    if (!stillLoaded()) return

    const song = toIpcCloneablePayload(getDeckSong(deck))
    if (!song?.filePath) return
    try {
      const sourceIsReadOnly = isDeckSongReadOnly(deck)
      const requiresVaultCopy = isExternalDjPlaybackSource(target.source, song)
      const currentSongsAreaListUuid = runtime.songsArea.songListUUID
      const currentSongsAreaNode = libraryUtils.getLibraryTreeByUUID(currentSongsAreaListUuid)
      const currentSongsAreaContainsSong = runtime.songsArea.songInfoArr.some(
        (item) => normalizePath(item.filePath) === normalizePath(song.filePath)
      )
      const sourceResolution = (await window.electron.ipcRenderer.invoke(
        'songList:resolve-by-file-path',
        song.filePath
      )) as {
        songListUuid?: string
        songListPath?: string
      } | null
      const sourceSongListUuid = String(sourceResolution?.songListUuid || '')
      const copyMode =
        actionMode === 'copy' ||
        sourceIsReadOnly ||
        resolveLibraryTransferActionModeForPlayback(sourceSongListUuid, song) === 'copy'
      const currentSongListIsSource =
        currentSongsAreaContainsSong && sourceSongListUuid === currentSongsAreaListUuid

      if (
        !copyMode &&
        ((sourceSongListUuid && sourceSongListUuid === targetSongListUUID) ||
          (currentSongListIsSource && currentSongsAreaListUuid === targetSongListUUID))
      ) {
        return
      }

      const targetNode = libraryUtils.getLibraryTreeByUUID(targetSongListUUID)
      const isMixtapeTarget =
        targetNode?.type === 'mixtapeList' || targetLibraryName === 'MixtapeLibrary'

      if (isMixtapeTarget) {
        if (isNoBpmSong(song)) {
          emitter.emit('songsArea/clipboardHint', {
            message: t('mixtape.noBpmBlocked')
          })
          return
        }
        let filePath = song.filePath
        if (requiresVaultCopy) {
          const copiedTracks = (await window.electron.ipcRenderer.invoke(
            'mixtape:copy-files-to-vault',
            { filePaths: [song.filePath] }
          )) as Array<{ sourcePath: string; targetPath: string }>
          filePath = String(copiedTracks[0]?.targetPath || '').trim()
          if (!filePath) {
            throw new Error('MIXTAPE_COPY_TO_VAULT_FAILED')
          }
        }
        const appendResult = (await window.electron.ipcRenderer.invoke('mixtape:append', {
          playlistId: targetSongListUUID,
          items: [
            {
              filePath,
              ...playbackTransferOrigin(
                target.source ||
                  sourceSongListUuid ||
                  (currentSongsAreaContainsSong ? currentSongsAreaListUuid : ''),
                song
              ),
              info: {
                ...buildPlayerSongSnapshot(filePath, song),
                mixOrder: song.mixOrder,
                mixtapeItemId: song.mixtapeItemId,
                analysisOnly: false,
                autoFilled: song.autoFilled
              }
            }
          ]
        })) as MixtapeAppendResult | null

        const skippedNoBpm = Math.max(0, Number(appendResult?.skippedNoBpm || 0))
        const inserted = Math.max(0, Number(appendResult?.inserted || 0))
        if (inserted <= 0) {
          if (skippedNoBpm > 0) {
            emitter.emit('songsArea/clipboardHint', {
              message: t('mixtape.noBpmBlocked')
            })
          }
          return
        }

        emitter.emit('playlistContentChanged', { uuids: [targetSongListUUID] })
        emitter.emit('songsArea/clipboardHint', {
          message: t('mixtape.addedToMixtape', { count: inserted })
        })
        return
      }

      const targetDirPath = libraryUtils.findDirPathByUuid(targetSongListUUID)
      if (!targetDirPath) {
        throw new Error(`target song list path not found: ${targetSongListUUID}`)
      }

      const movedPaths = (await window.electron.ipcRenderer.invoke(
        'moveSongsToDir',
        [song.filePath],
        targetDirPath,
        copyMode
          ? {
              mode: 'copy',
              curatedArtistNames: [song.artist || '']
            }
          : {
              curatedArtistNames: [song.artist || '']
            }
      )) as string[]
      const nextFilePath = String(movedPaths?.[0] || '').trim()
      if (!nextFilePath) {
        throw new Error('deck move returned empty target path')
      }
      if (!copyMode && target.source === EXTERNAL_PLAYLIST_UUID) {
        removeExternalPlaylistSongs([song.filePath])
      }
      if (!copyMode) {
        const oldPathKey = normalizePath(song.filePath)
        for (const candidateDeck of ['top', 'bottom'] as const) {
          const candidateSong = getDeckSong(candidateDeck)
          if (!candidateSong || normalizePath(candidateSong.filePath) !== oldPathKey) continue
          const movedSong = buildMovedDeckSong(candidateSong, nextFilePath)
          setDeckSong(candidateDeck, movedSong)
          runtime.horizontalBrowseDecks[`${candidateDeck}SongListUUID`] = targetSongListUUID
          const existingList = runtime.horizontalBrowseDecks[`${candidateDeck}SongListData`]
          if (
            candidateDeck === deck &&
            targetSongListUUID === sourceSongListUuid &&
            Array.isArray(existingList) &&
            existingList.length > 0
          ) {
            runtime.horizontalBrowseDecks[`${candidateDeck}SongListData`] = existingList.map(
              (item) => (normalizePath(item.filePath) === oldPathKey ? movedSong : item)
            )
          } else {
            runtime.horizontalBrowseDecks[`${candidateDeck}SongListData`] = [movedSong]
          }
          await params.onDeckSongMoved?.(candidateDeck, movedSong, targetSongListUUID)
        }
      }
      await copySongCueDefinitionsToTargets([{ targetFilePath: nextFilePath, sourceSong: song }])

      if (!copyMode && currentSongListIsSource && currentSongsAreaNode?.type === 'songList') {
        emitter.emit('songsRemoved', {
          listUUID: currentSongsAreaListUuid,
          paths: [song.filePath]
        })
      }

      emitter.emit('playlistContentChanged', {
        uuids: [sourceSongListUuid, targetSongListUUID].filter(Boolean)
      })
    } catch (error) {
      console.error('[horizontal-browse] move deck song failed', error)
      emitter.emit('songsArea/clipboardHint', {
        message: t('tracks.transferFailed', { name: song.fileName || song.filePath })
      })
    }
  }

  const handleDeckMoveDialogCancel = () => {
    clearPendingState()
  }

  return {
    selectSongListDialogVisible,
    selectSongListDialogTargetLibraryName,
    selectSongListDialogActionMode,
    isDeckSongReadOnly,
    openDeckMoveDialog,
    handleDeckMoveSong,
    handleDeckMoveDialogCancel
  }
}
