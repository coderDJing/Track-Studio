import { adjacentPlayableSong } from '@renderer/utils/playbackQueue'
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
  const adjacentSong = (direction: 1 | -1) =>
    adjacentPlayableSong(
      runtime.playingData.playingSongListData,
      runtime.playingData.playingSong,
      direction
    )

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
      if (runtime.setting.autoPlayNextSong && adjacentSong(1)) {
        void nextSong()
      } else {
        player.seek(endTime, true)
        player.pause()
      }
      return
    }

    player.skip(skipAmount, true)
  }

  const fastBackward = () => {
    audioPlayer.value?.skip(runtime.setting.fastBackwardTime, true)
  }

  let transitionEpoch = 0
  async function transition(candidate: ISongInfo) {
    const version = ++transitionEpoch
    if (candidate.icloudOrigin) {
      const { playingSong, playingSongListUUID } = runtime.playingData
      const ready = await prepareCloudTransition(runtime, candidate)
      if (
        version !== transitionEpoch ||
        runtime.playingData.playingSong !== playingSong ||
        runtime.playingData.playingSongListUUID !== playingSongListUUID
      )
        return
      const index = runtime.playingData.playingSongListData.findIndex(
        (song) =>
          song.icloudOrigin?.key === candidate.icloudOrigin?.key &&
          song.icloudOrigin?.rootToken === candidate.icloudOrigin?.rootToken
      )
      if (!ready || index < 0) return
      runtime.playingData.playingSongListData.splice(index, 1, ready)
      candidate = ready
    }
    runtime.playerReady = false
    runtime.isSwitchingSong = true
    isInternalSongChange.value = true
    runtime.playingData.playingSong = candidate
    requestLoadSong(candidate.filePath)
  }
  let stopWaiting: (() => void) | undefined
  const cancelPendingNavigation = () => {
    transitionEpoch++
    stopWaiting?.()
    stopWaiting = undefined
  }
  onScopeDispose(cancelPendingNavigation, true)

  const navigate = async (direction: 1 | -1) => {
    cancelPendingNavigation()
    const candidate = adjacentSong(direction)
    if (candidate) await transition(candidate)
  }
  const nextSong = () => navigate(1)
  const previousSong = () => navigate(-1)

  const autoAdvance = () => {
    cancelPendingNavigation()
    const candidate = adjacentSong(1)
    if (candidate) return transition(candidate)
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
        adjacentSong(1),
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
        const next = adjacentSong(1)
        if (next || !externalScanStatus.value?.pending) cancelPendingNavigation()
        if (next) void transition(next)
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
