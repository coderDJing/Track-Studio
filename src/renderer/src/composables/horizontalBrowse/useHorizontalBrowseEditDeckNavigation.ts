import { adjacentPlayableSong } from '@renderer/utils/playbackQueue'
import { beginPlaybackSelection } from '@renderer/utils/songListPlaybackSelection'
import { computed, ref, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import { beginHorizontalBrowseDeckInteraction } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTimeline'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  icloudDeckFileNeedsLocalCopy,
  icloudDeckQueueIndex,
  materializeIcloudDeckSong,
  notifyIcloudDeckLocalized
} from '@renderer/utils/icloudPlayback'

type DeckKey = HorizontalBrowseDeckKey
type HorizontalBrowseEditBeatStep = 4 | 8 | 16 | 32 | 128

type UseHorizontalBrowseEditDeckNavigationParams = {
  topDeckSong: Ref<ISongInfo | null>
  assignSongToDeck: (deck: DeckKey, song: ISongInfo) => Promise<(() => boolean) | undefined>
  handleDeckBeatJump: (deck: DeckKey, direction: -1 | 1, beatCount: number) => void
  resolveDeckPlaying: (deck: DeckKey) => boolean
  handleDeckPlayPauseToggle: (deck: DeckKey) => void
}

const resolveSongQueueKey = (song: ISongInfo | null | undefined) => {
  const origin = song?.qqMusicOrigin
  const qqTrackKey = origin && `qqmusic-track:${origin.id}/${origin.mid}`
  return String(song?.mixtapeItemId || qqTrackKey || song?.filePath || '').trim()
}

const resolveSongFilePath = (song: ISongInfo | null | undefined) =>
  String(song?.filePath || '').trim()

export const useHorizontalBrowseEditDeckNavigation = ({
  topDeckSong,
  assignSongToDeck,
  handleDeckBeatJump,
  resolveDeckPlaying,
  handleDeckPlayPauseToggle
}: UseHorizontalBrowseEditDeckNavigationParams) => {
  const runtime = useRuntimeStore()
  const editBeatStep = ref<HorizontalBrowseEditBeatStep>(4)

  const adjacent = (direction: -1 | 1) =>
    adjacentPlayableSong(
      runtime.horizontalBrowseDecks.topSongListData,
      topDeckSong.value,
      direction
    )
  const previousSong = computed(() => adjacent(-1))
  const nextSong = computed(() => adjacent(1))
  const canPreviousEditSong = computed(() => Boolean(previousSong.value))
  const canNextEditSong = computed(() => Boolean(nextSong.value))

  const loadEditAdjacentSong = (direction: -1 | 1) => {
    const candidate = direction === 1 ? nextSong.value : previousSong.value
    if (!candidate) return false
    const filePath = resolveSongFilePath(candidate)
    if (!filePath) return false
    const shouldResumePlayback = resolveDeckPlaying('top')
    const fromPath = resolveSongFilePath(topDeckSong.value)
    const assign = (song: ISongInfo, assignPath: string) => {
      beginHorizontalBrowseDeckInteraction('top', assignPath)
      void assignSongToDeck('top', { ...song }).then((assignmentIsCurrent) => {
        if (shouldResumePlayback && assignmentIsCurrent?.() && !resolveDeckPlaying('top')) {
          handleDeckPlayPauseToggle('top')
        }
      })
    }
    if (!icloudDeckFileNeedsLocalCopy(candidate)) {
      assign(candidate, filePath)
      return true
    }
    // 只下载这一首。取消、换歌或这次切歌被新的切歌盖掉时，不装轨。
    const isCurrent = beginPlaybackSelection('top')
    const mode = runtime.mainWindowBrowseMode
    void materializeIcloudDeckSong(candidate).then((ready) => {
      if (!ready || !isCurrent() || runtime.mainWindowBrowseMode !== mode) return
      if (resolveSongFilePath(topDeckSong.value) !== fromPath) return
      const queue = runtime.horizontalBrowseDecks.topSongListData
      const index = icloudDeckQueueIndex(queue, ready)
      if (index < 0) return
      queue.splice(index, 1, ready)
      const relative = ready.icloudOrigin?.relativePath || ''
      const localPath = resolveSongFilePath(ready)
      if (relative && localPath) notifyIcloudDeckLocalized(relative, localPath)
      assign(ready, resolveSongFilePath(ready))
    })
    return true
  }

  const jumpEditDeckByBeats = (direction: -1 | 1) => {
    if (!topDeckSong.value) return
    handleDeckBeatJump('top', direction, editBeatStep.value)
  }

  return {
    editBeatStep,
    canPreviousEditSong,
    canNextEditSong,
    loadEditAdjacentSong,
    jumpEditDeckByBeats
  }
}
