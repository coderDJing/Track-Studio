import { computed, onMounted, onUnmounted, watch, type ComputedRef, type Ref } from 'vue'
import { adjacentPlayableSong } from '@renderer/utils/playbackQueue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'

export function usePlayerMediaSession(params: {
  runtime: ReturnType<typeof useRuntimeStore>
  isPlaying: Ref<boolean> | ComputedRef<boolean>
  onPlay: () => void
  onPause: () => void
  onPreviousSong: () => void
  onNextSong: () => void
}) {
  const { runtime, isPlaying, onPlay, onPause, onPreviousSong, onNextSong } = params
  let artworkUrl = ''

  const hasPrev = computed(
    () =>
      !!adjacentPlayableSong(
        runtime.playingData.playingSongListData,
        runtime.playingData.playingSong,
        -1
      )
  )
  const hasNext = computed(
    () =>
      !!adjacentPlayableSong(
        runtime.playingData.playingSongListData,
        runtime.playingData.playingSong,
        1
      )
  )

  const revokeArtworkUrl = () => {
    if (artworkUrl) {
      try {
        URL.revokeObjectURL(artworkUrl)
      } catch {
        /* ignore */
      }
      artworkUrl = ''
    }
  }

  const updateMediaSessionMetadata = () => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const song = runtime.playingData.playingSong
    const mediaSession = navigator.mediaSession

    revokeArtworkUrl()

    let artwork: Array<{ src: string; sizes?: string; type?: string }> | undefined
    try {
      if (song?.cover?.data && song?.cover?.format) {
        const blob = new Blob([Uint8Array.from(song.cover.data)], { type: song.cover.format })
        artworkUrl = URL.createObjectURL(blob)
        artwork = [
          {
            src: artworkUrl,
            sizes: '512x512',
            type: song.cover.format
          }
        ]
      }
    } catch {
      // 忽略封面生成异常
    }

    mediaSession.metadata = new window.MediaMetadata({
      title: song?.title || t('tracks.unknownTrack'),
      artist: song?.artist || t('tracks.unknownArtist'),
      album: song?.album || '',
      artwork
    })
  }

  const updatePlaybackState = () => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = isPlaying.value ? 'playing' : 'paused'
  }

  const updateActionHandlers = () => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const ms = navigator.mediaSession

    ms.setActionHandler('play', () => {
      if (!isPlaying.value) onPlay()
    })
    ms.setActionHandler('pause', () => {
      if (isPlaying.value) onPause()
    })
    ms.setActionHandler('previoustrack', hasPrev.value ? () => onPreviousSong() : null)
    ms.setActionHandler('nexttrack', hasNext.value ? () => onNextSong() : null)
  }

  onMounted(() => {
    updateMediaSessionMetadata()
    updatePlaybackState()
    updateActionHandlers()
  })

  watch(
    () => runtime.playingData.playingSong,
    () => {
      updateMediaSessionMetadata()
      updateActionHandlers()
    }
  )

  watch([hasPrev, hasNext], () => {
    updateActionHandlers()
  })

  watch(isPlaying, () => {
    updatePlaybackState()
  })

  onUnmounted(() => {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      const ms = navigator.mediaSession
      ms.setActionHandler('play', null)
      ms.setActionHandler('pause', null)
      ms.setActionHandler('previoustrack', null)
      ms.setActionHandler('nexttrack', null)
      try {
        navigator.mediaSession.metadata = null
      } catch {}
    }
    revokeArtworkUrl()
  })

  return {
    hasPrev,
    hasNext
  }
}
