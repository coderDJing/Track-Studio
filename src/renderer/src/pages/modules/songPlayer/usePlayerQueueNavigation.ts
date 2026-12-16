import { adjacentPlayableSong } from '@renderer/utils/playbackQueue'
import { prepareQqTrack } from '@renderer/utils/qqMusic'
import { beginQqPlaybackRequest } from '@renderer/utils/qqMusicCatalogView'
import {
  fulfillNeteasePendingSetSong,
  isNeteasePendingSetSong
} from '@renderer/utils/neteaseLocalFiles'
import emitter from '@renderer/utils/mitt'
import { prepareCloudTransition } from '@renderer/utils/icloudPlayback'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { externalScanStatus } from '@renderer/utils/externalPlaylist'
import { onScopeDispose, watch, type Ref } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'
import type { WebAudioPlayer } from './webAudioPlayer'
export function usePlayerQueueNavigation({
  runtime,
  audioPlayer,
  isInternalSongChange,
  requestLoadSong
}: {
  runtime: ReturnType<typeof useRuntimeStore>
  audioPlayer: Ref<WebAudioPlayer | null>
  isInternalSongChange: Ref<boolean>
  requestLoadSong: (path: string) => void
}) {
  const fastForward = () => {
    const player = audioPlayer.value
    if (!player) return

    if (runtime.isSwitchingSong || !runtime.playerReady) {
      return
    }

    const duration = player.getDuration()
    if (!duration || Number.isNaN(duration)) return

    const skipAmount = runtime.setting.fastForwardTime

    const endTime = duration
    const currentTime = player.getCurrentTime()
    const targetTime = currentTime + skipAmount

    const epsilon = 0.01

    if (targetTime >= endTime - epsilon) {
      if (runtime.setting.autoPlayNextSong && findAdjacentSong(1)) {
        runtime.playerReady = false
        runtime.isSwitchingSong = true
        nextSong()
      } else {
        player.seek(endTime, true)
        player.pause()
      }
      return
    }

    player.skip(skipAmount, true)
  }

  const fastBackward = () => {
    if (runtime.isSwitchingSong || !runtime.playerReady) return
    audioPlayer.value?.skip(runtime.setting.fastBackwardTime, true)
  }

  const findAdjacentSong = (direction: 1 | -1) =>
    adjacentPlayableSong(
      runtime.playingData.playingSongListData,
      runtime.playingData.playingSong,
      direction
    )

  let pendingStreamingStep = false
  let transitionEpoch = 0
  async function transition(candidate: ISongInfo, version: number) {
    const before = runtime.playingData.playingSong
    const list = runtime.playingData.playingSongListUUID
    const current = () =>
      version === transitionEpoch &&
      runtime.playingData.playingSong === before &&
      runtime.playingData.playingSongListUUID === list
    const finishWithoutSwitching = () => {
      if (!current()) return
      runtime.playerReady = true
      runtime.isSwitchingSong = false
    }
    if (candidate.qqMusicOrigin || isNeteasePendingSetSong(candidate)) {
      pendingStreamingStep = true
      const latest = beginQqPlaybackRequest()
      const { qqMusicOrigin, setItemId } = candidate
      try {
        const ready = qqMusicOrigin
          ? await prepareQqTrack(candidate)
          : await fulfillNeteasePendingSetSong(candidate)
        if (!current()) return
        const rows = runtime.playingData.playingSongListData
        const index = rows.findIndex((row) => {
          if (setItemId) return row.setItemId === setItemId
          if (qqMusicOrigin) return row.qqMusicOrigin?.mid === qqMusicOrigin.mid
          return sameRendererFilePath(row.filePath, candidate.filePath)
        })
        if (!latest() || !ready || index < 0) {
          finishWithoutSwitching()
          return
        }
        candidate = qqMusicOrigin
          ? { ...rows[index], filePath: ready.filePath, title: ready.title }
          : ready
        rows.splice(index, 1, candidate)
      } catch (error) {
        if (current() && latest()) {
          emitter.emit('songsArea/clipboardHint', {
            message: error instanceof Error ? error.message : String(error)
          })
        }
        finishWithoutSwitching()
        return
      } finally {
        if (version === transitionEpoch) pendingStreamingStep = false
      }
    }
    if (candidate.icloudOrigin) {
      pendingStreamingStep = true
      try {
        const ready = await prepareCloudTransition(runtime, candidate)
        if (!current()) return
        const index = runtime.playingData.playingSongListData.findIndex(
          (song) =>
            song.icloudOrigin?.key === candidate.icloudOrigin?.key &&
            song.icloudOrigin?.rootToken === candidate.icloudOrigin?.rootToken
        )
        if (!ready || index < 0) {
          finishWithoutSwitching()
          return
        }
        runtime.playingData.playingSongListData.splice(index, 1, ready)
        candidate = ready
      } catch (error) {
        if (current()) {
          emitter.emit('songsArea/clipboardHint', {
            message: error instanceof Error ? error.message : String(error)
          })
        }
        finishWithoutSwitching()
        return
      } finally {
        if (version === transitionEpoch) pendingStreamingStep = false
      }
    }
    runtime.playerReady = false
    runtime.isSwitchingSong = true
    isInternalSongChange.value = true
    runtime.playingData.playingSong = candidate
    requestLoadSong(candidate.filePath)
  }
  let stopWaiting: (() => void) | undefined
  const cancelPendingNavigation = () => {
    if (pendingStreamingStep) {
      pendingStreamingStep = false
      runtime.playerReady = true
      runtime.isSwitchingSong = false
    }
    transitionEpoch++
    stopWaiting?.()
    stopWaiting = undefined
  }
  onScopeDispose(cancelPendingNavigation, true)

  const navigate = async (direction: 1 | -1) => {
    cancelPendingNavigation()
    const candidate = findAdjacentSong(direction)
    if (candidate) await transition(candidate, transitionEpoch)
  }
  const nextSong = () => navigate(1)
  const previousSong = () => navigate(-1)

  const autoAdvance = () => {
    cancelPendingNavigation()
    const candidate = findAdjacentSong(1)
    if (candidate) return transition(candidate, transitionEpoch)
    const { playingSong, playingSongListUUID } = runtime.playingData
    if (
      !playingSong ||
      playingSongListUUID !== EXTERNAL_PLAYLIST_UUID ||
      !externalScanStatus.value?.pending
    )
      return
    // 短采样可能在下一批扫描完成前播完。只在这次试听仍然有效时接播。
    const filePath = playingSong.filePath
    stopWaiting = watch(
      () => [
        runtime.playingData.playingSongListUUID,
        runtime.playingData.playingSong?.filePath,
        runtime.setting.autoPlayNextSong,
        externalScanStatus.value,
        findAdjacentSong(1),
        audioPlayer.value?.playingState.value
      ],
      () => {
        if (
          runtime.playingData.playingSongListUUID !== playingSongListUUID ||
          !sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath) ||
          !runtime.setting.autoPlayNextSong ||
          audioPlayer.value?.isPlaying()
        ) {
          cancelPendingNavigation()
          return
        }
        const next = findAdjacentSong(1)
        if (next || !externalScanStatus.value?.pending) cancelPendingNavigation()
        if (next) void transition(next, transitionEpoch)
      }
    )
  }
  return {
    fastForward,
    fastBackward,
    nextSong,
    previousSong,
    autoAdvance,
    cancelPendingNavigation
  }
}
