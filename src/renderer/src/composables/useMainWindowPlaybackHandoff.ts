import emitter from '@renderer/utils/mitt'
import {
  MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT,
  clonePlaybackHandoffSong,
  clonePlaybackHandoffSongList,
  normalizePlaybackHandoffSeconds,
  type MainWindowBrowseMode,
  type MainWindowPlaybackHandoff,
  type MainWindowPlaybackSnapshot,
  type MainWindowPlaybackSnapshotRequest
} from '@renderer/utils/mainWindowPlaybackHandoff'

const MAIN_WINDOW_PLAYBACK_SNAPSHOT_TIMEOUT_MS = 200

export const useMainWindowPlaybackHandoff = () => {
  let handoffId = 0

  const requestMainWindowPlaybackSnapshot = (sourceMode: MainWindowBrowseMode) =>
    new Promise<MainWindowPlaybackSnapshot | null>((resolve) => {
      let settled = false
      let timer: number | null = window.setTimeout(() => {
        finish(null)
      }, MAIN_WINDOW_PLAYBACK_SNAPSHOT_TIMEOUT_MS)

      const finish = (snapshot: MainWindowPlaybackSnapshot | null) => {
        if (settled) return
        settled = true
        if (timer !== null) {
          window.clearTimeout(timer)
          timer = null
        }
        resolve(snapshot)
      }

      const request: MainWindowPlaybackSnapshotRequest = {
        sourceMode,
        respond: finish
      }
      emitter.emit(MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT, request)
    })

  const prepareMainWindowPlaybackHandoff = async (
    sourceMode: MainWindowBrowseMode,
    targetMode: MainWindowBrowseMode
  ): Promise<MainWindowPlaybackHandoff | null> => {
    const snapshot = await requestMainWindowPlaybackSnapshot(sourceMode)
    if (!snapshot?.song) return null

    return {
      id: ++handoffId,
      sourceMode,
      targetMode,
      song: clonePlaybackHandoffSong(snapshot.song),
      songListUUID: String(snapshot.songListUUID || '').trim(),
      songListData: clonePlaybackHandoffSongList(snapshot.songListData),
      currentSec: normalizePlaybackHandoffSeconds(snapshot.currentSec),
      shouldPlay: Boolean(snapshot.shouldPlay)
    }
  }

  return {
    prepareMainWindowPlaybackHandoff
  }
}
