import { shallowRef, watch, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { ScreeningUndoResult } from '@shared/screeningUndo'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { localPlayerActionsAllowed } from '@renderer/utils/activeSongListContext'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { findCuratedPlaylist, resolveScreeningSource } from './quickCuratedMove'
import { resolvePlaybackChangedPlaylistUuids } from './playbackSavedFilterSource'
import type { BrowserPlaybackResume } from './useSongLoader'
import type { WebAudioPlayer } from './webAudioPlayer'

type Runtime = ReturnType<typeof useRuntimeStore>
type Options = {
  runtime: Runtime
  audioPlayer: Ref<Pick<WebAudioPlayer, 'getCurrentTime' | 'isPlaying'> | null>
  isFileOperationInProgress: Ref<boolean>
  isInternalSongChange: Ref<boolean>
  pendingBrowserStart?: (song: ISongInfo) => BrowserPlaybackResume | null
  cancelPendingNavigation: () => void
  requestLoadSong: (path: string, resume?: BrowserPlaybackResume) => void
}
export type ScreeningPosition = {
  song: ISongInfo
  queue: ISongInfo[]
  listUuid: string
  sourceUuid: string
  index: number
  start: BrowserPlaybackResume
}
type Snapshot = ScreeningPosition & { destination: string; playlistName?: string }
export type ScreeningUndoEntry = {
  token: string
  playlistName?: string
  retained?: boolean
  busy?: boolean
}
export type ScreeningOutcome = {
  screeningUndoToken?: string
  screeningMovedTo?: string
  retained?: number
}

export function useScreeningUndo(options: Options) {
  const { runtime, audioPlayer, isFileOperationInProgress } = options
  const entry = shallowRef<ScreeningUndoEntry | null>(null)
  let last: { snapshot: Snapshot; notice: ScreeningUndoEntry } | null = null
  let pending: Snapshot | null = null
  let queued = false
  const hint = (key: string) => emitter.emit('songsArea/clipboardHint', { message: t(key) })

  watch(
    () => runtime.libraryTree.uuid,
    () => {
      last = null
      pending = null
      queued = false
      entry.value = null
    },
    { flush: 'sync' }
  )

  // Shift+E 校验目标期间尚未动文件。此时撤销只取消这一次请求，不能误撤上一首。
  function prepareQuickMove() {
    if (isFileOperationInProgress.value) return
    const check = { token: '' }
    entry.value = check
    return () => {
      if (entry.value !== check) return false
      entry.value = last?.notice ?? null
      return true
    }
  }

  function capturePosition(targetSong?: ISongInfo): ScreeningPosition | undefined {
    const source = resolveScreeningSource(runtime)
    if (!source) return
    const { song, listUuid, sourceUuid } = source
    if (targetSong && !sameRendererFilePath(targetSong.filePath, song.filePath)) return
    const queue = runtime.playingData.playingSongListData
    const index = queue.findIndex((row) => sameRendererFilePath(row.filePath, song.filePath))
    const player = audioPlayer.value
    return {
      song: { ...song },
      queue,
      listUuid,
      sourceUuid,
      index: Math.max(0, index),
      start: options.pendingBrowserStart?.(song) ?? {
        currentSec: player?.getCurrentTime() ?? 0,
        shouldPlay: player?.isPlaying() ?? runtime.playingData.playing
      }
    }
  }

  function begin(targetUuid?: string, position = capturePosition()) {
    if (!position) return
    const playlist = targetUuid ? findCuratedPlaylist(runtime, targetUuid) : null
    if (targetUuid && !playlist) return
    pending = {
      ...position,
      destination: targetUuid ?? RECYCLE_BIN_UUID,
      playlistName: playlist?.dirName
    }
    queued = false
    entry.value = { token: '' }
    return { captureScreeningUndo: true, screeningTrackNumber: position.song.playlistTrackNumber }
  }

  // 只有落盘成功才替换上一笔。排队的撤销不能越过失败的操作，撤掉更早的一首。
  function finish(outcome?: ScreeningOutcome) {
    if (!pending) return
    const snapshot = pending
    pending = null
    const requested = queued
    queued = false
    const token = outcome?.screeningUndoToken
    if (token) {
      last = {
        snapshot,
        notice: { token, playlistName: snapshot.playlistName, retained: !!outcome.retained }
      }
    } else if (outcome) {
      last = null
    }
    entry.value = last?.notice ?? null
    if (requested && token) void undo()
  }

  function restore(
    snapshot: Snapshot,
    result: Extract<ScreeningUndoResult, { ok: true }>,
    resume: boolean
  ) {
    const { listUuid, sourceUuid, destination, start } = snapshot
    const song = { ...snapshot.song, filePath: result.filePath }
    if (result.playlistTrackNumber) song.playlistTrackNumber = result.playlistTrackNumber
    const originalIndex = song.playlistTrackNumber ? song.playlistTrackNumber - 1 : snapshot.index
    const playing = runtime.playingData
    // 歌单按磁盘顺序插入，播放队列可能有独立的筛选和排序。
    if (result.removedPath) {
      emitter.emit('songsRemoved', {
        listUUID: destination,
        paths: [result.removedPath],
        screeningMovedTo: result.filePath
      })
    }
    emitter.emit('songsArea/optimistic-restore', {
      listUUID: listUuid,
      items: [{ song, index: listUuid === sourceUuid ? originalIndex : snapshot.index }]
    })
    if (listUuid !== sourceUuid) {
      const localSong = { ...song }
      delete localSong.savedFilterSourceUuid
      emitter.emit('songsArea/optimistic-restore', {
        listUUID: sourceUuid,
        items: [{ song: localSong, index: originalIndex }]
      })
    }
    emitter.emit('playlistContentChanged', {
      uuids: resolvePlaybackChangedPlaylistUuids(listUuid, song, [destination])
    })
    if (!resume) return
    const rows =
      playing.playingSongListUUID === listUuid
        ? playing.playingSongListData
        : runtime.songsArea.songListUUID === listUuid
          ? runtime.songsArea.songInfoArr
          : snapshot.queue.filter((row) => !sameRendererFilePath(row.filePath, song.filePath))
    const existing = rows.find((row) => sameRendererFilePath(row.filePath, song.filePath))
    const queue = existing ? rows : [...rows]
    if (!existing) queue.splice(snapshot.index, 0, song)
    emitter.emit('waveform-preview:stop', { reason: 'switch' })
    options.cancelPendingNavigation()
    options.isInternalSongChange.value = true
    playing.playingSongListUUID = listUuid
    playing.playingSongListData = queue
    playing.playingSong = existing ?? song
    options.requestLoadSong(song.filePath, start)
  }

  async function undo() {
    if (pending) {
      queued = true
      return
    }
    if (entry.value?.token === '') {
      entry.value = last?.notice ?? null
      return
    }
    if (!last || isFileOperationInProgress.value) return
    const record = last
    const { notice, snapshot } = record
    const playing = runtime.playingData
    const beforeList = playing.playingSongListUUID
    const beforePath = playing.playingSong?.filePath
    isFileOperationInProgress.value = true
    entry.value = { ...notice, busy: true }
    try {
      const result: ScreeningUndoResult = await window.electron.ipcRenderer.invoke(
        'screening:undo',
        notice.token
      )
      if (record !== last) return
      if (!result.ok) {
        if (result.reason !== 'failed') last = null
        hint(
          result.reason === 'failed' ? 'tracks.screeningUndoFailed' : 'tracks.screeningUndoChanged'
        )
        return
      }
      last = null
      // 等待磁盘期间用户已经主动切歌时，只还原文件和列表。
      const resume =
        runtime.mainWindowBrowseMode === 'browser' &&
        !runtime.miniPlayerSession.open &&
        localPlayerActionsAllowed(playing.playingSong) &&
        playing.playingSongListUUID === beforeList &&
        sameRendererFilePath(playing.playingSong?.filePath, beforePath)
      restore(snapshot, result, resume)
      if (result.libraryUpdateFailed) hint('tracks.screeningUndoUpdateFailed')
    } catch (error) {
      console.error('Failed to undo screening action', error)
      hint(last ? 'tracks.screeningUndoFailed' : 'tracks.screeningUndoUpdateFailed')
    } finally {
      isFileOperationInProgress.value = false
      entry.value = last?.notice ?? null
    }
  }

  return { entry, prepareQuickMove, capturePosition, begin, finish, undo }
}
