import type {
  LibraryTransferActionMode,
  LibraryTransferTarget
} from '@renderer/utils/libraryTransfer'
import type { ComputedRef, Ref } from 'vue'
import { useMiniPlayerHost } from '@renderer/composables/miniPlayer/useMiniPlayerHost'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { WebAudioPlayer } from './webAudioPlayer'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import { resolveNeteaseLocalPath } from '@renderer/utils/neteaseLocalFiles'
import { normalizeMiniPlayerSeekRatio } from '@shared/miniPlayerWindow'
import { exportPlayingSong } from './exportPlayingSong'
import { exportQqTracks, importQqTracks } from '@renderer/utils/qqMusic'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'

type MainPlayerActions = {
  pause: () => void
  jumpSection: (direction: -1 | 1) => void
  playAtSeconds: (seconds: number) => void
  togglePlayPause: () => void
  nextSong: () => void
  previousSong: () => void
  fastForward: () => void
  fastBackward: () => void
  delSong: (options?: { confirmed?: boolean }) => void | Promise<void>
  delAllAbove: (options?: { confirmed?: boolean }) => void | Promise<void>
  handleMoveSong: (
    targetUuid: string,
    remote?: {
      libraryName: LibraryTransferTarget
      actionMode: LibraryTransferActionMode
    }
  ) => Promise<void>
  setPlaybackRangeStartPercent: (value: number) => void
  setPlaybackRangeEndPercent: (value: number) => void
  savePlaybackRange: () => void | Promise<void>
  togglePlaybackRange: () => void | Promise<void>
}

export function useMainPlayerMiniPlayer(params: {
  runtime: ReturnType<typeof useRuntimeStore>
  audioPlayer: Ref<WebAudioPlayer | null>
  isPlaying: ComputedRef<boolean>
  playerCurrentSeconds: Ref<number>
  playerWaveformDurationSec: ComputedRef<number>
  playerWaveformRenderRevision: Ref<number>
  waveformShow: Ref<boolean>
  bpm: Ref<number | string>
  isInternalSongChange: Ref<boolean>
  requestLoadSong: (filePath: string) => void
  play: () => void
  actions: MainPlayerActions
  setVolume: (value: number) => void
  getVolume: () => number
}) {
  const seekPercent = (percent: number) => {
    const player = params.audioPlayer.value
    if (!player || !params.waveformShow.value) return
    const duration = params.playerWaveformDurationSec.value
    if (!(duration > 0)) return
    player.seek(normalizeMiniPlayerSeekRatio(percent) * duration, true)
  }

  const exportTrackWithFolder = async (folderPath: string, deleteAfter: boolean) => {
    let song = params.runtime.playingData.playingSong
    if (!song?.filePath || !folderPath) return
    if (song.qqMusicOrigin) {
      const { id, mid } = song.qqMusicOrigin
      await exportQqTracks(id, [mid], folderPath).catch((error) =>
        confirm({ title: t('qqMusic.name'), content: [String(error)], confirmShow: false })
      )
      return
    }
    const listUUID = params.runtime.playingData.playingSongListUUID
    const copyOnly = isExternalDjPlaybackSource(listUUID, song) || isNeteaseStreamSong(song)
    // 小窗菜单走的是命令通道，绕开了主播放器菜单的显隐：
    // 网易云的流媒体行没有文件，先落地再用真实路径导出。
    if (isNeteaseStreamSong(song)) {
      const localPath = await resolveNeteaseLocalPath(song.neteaseSongId || '')
      if (!localPath) return
      song = { ...song, filePath: localPath, neteaseDownloaded: true }
    }
    await exportPlayingSong(params, song, listUUID, folderPath, deleteAfter && !copyOnly)
  }

  return useMiniPlayerHost({
    runtime: params.runtime,
    audioPlayer: params.audioPlayer,
    isPlaying: params.isPlaying,
    playerCurrentSeconds: params.playerCurrentSeconds,
    playerWaveformDurationSec: params.playerWaveformDurationSec,
    playerWaveformRenderRevision: params.playerWaveformRenderRevision,
    waveformShow: params.waveformShow,
    actions: {
      play: params.play,
      pause: params.actions.pause,
      togglePlayPause: params.actions.togglePlayPause,
      nextSong: params.actions.nextSong,
      previousSong: params.actions.previousSong,
      fastForward: params.actions.fastForward,
      fastBackward: params.actions.fastBackward,
      delSong: params.actions.delSong,
      delAllAbove: params.actions.delAllAbove,
      handleMoveSong: async (targetUuid, remote) => {
        const playing = params.runtime.playingData.playingSong
        const origin = playing?.qqMusicOrigin
        if (!origin || !remote) return params.actions.handleMoveSong(targetUuid, remote)
        await importQqTracks(origin.id, [origin.mid], remote.libraryName, targetUuid, false, {
          songs: [playing]
        }).catch((error) =>
          confirm({ title: t('qqMusic.import'), content: [String(error)], confirmShow: false })
        )
      },
      exportTrackWithFolder,
      jumpSection: params.actions.jumpSection,
      playAtSeconds: params.actions.playAtSeconds,
      seekPercent,
      setPlaybackRangeStartPercent: params.actions.setPlaybackRangeStartPercent,
      setPlaybackRangeEndPercent: params.actions.setPlaybackRangeEndPercent,
      savePlaybackRange: params.actions.savePlaybackRange,
      togglePlaybackRange: params.actions.togglePlaybackRange,
      setVolume: params.setVolume,
      getVolume: params.getVolume
    }
  })
}
