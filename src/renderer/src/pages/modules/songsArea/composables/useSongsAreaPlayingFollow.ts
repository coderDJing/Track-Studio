import { computed, onScopeDispose, watch, type ComputedRef } from 'vue'
import type { LibraryRenamePatch } from '@renderer/utils/libraryDirectoryRename'
import emitter from '@renderer/utils/mitt'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from '../../../../../../types/globals'
import { useHarmonicReferenceKey } from '@renderer/composables/useHarmonicReferenceKey'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { createSongRowPlaybackLookup } from '@renderer/utils/songRowPlaybackIdentity'

type SongsAreaViewState = 'welcome' | 'blank' | 'loading' | 'list'

// 当前播放行高亮、和声参考调，以及「滚到正在播放」的手动/自动跟随。
export function useSongsAreaPlayingFollow(params: {
  runtime: ReturnType<typeof useRuntimeStore>
  songsAreaState: ISongsAreaPaneRuntimeState
  viewState: ComputedRef<SongsAreaViewState>
  getRowKey: (song: ISongInfo) => string
  scrollToIndex: (index: number) => void
  scrollToIndexIfNeeded: (index: number) => void
  resolvePlayingRowKeys?: (song: ISongInfo | null | undefined) => string[]
}) {
  const { runtime, songsAreaState, viewState, getRowKey, scrollToIndex, scrollToIndexIfNeeded } =
    params

  const normalizePath = (filePath: string) =>
    normalizeFilePathForComparison(
      filePath,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )
  const playingRowLookup = computed(() =>
    createSongRowPlaybackLookup(songsAreaState.songInfoArr, getRowKey, normalizePath)
  )
  const resolvePlayingRowKeys =
    params.resolvePlayingRowKeys ??
    ((song: ISongInfo | null | undefined) => playingRowLookup.value(song))
  const playingSongFilePathForRows = computed(
    () => resolvePlayingRowKeys(runtime.playingData.playingSong)[0]
  )
  const playingSongFilePathsForRows = computed(() => {
    return [
      ...new Set([
        ...resolvePlayingRowKeys(runtime.playingData.playingSong),
        ...resolvePlayingRowKeys(runtime.horizontalBrowseDecks.topSong),
        ...resolvePlayingRowKeys(runtime.horizontalBrowseDecks.bottomSong)
      ])
    ]
  })
  const harmonicReferenceKeyForRows = useHarmonicReferenceKey(runtime)
  const currentPlayingRowKey = computed(() => {
    if (runtime.mainWindowBrowseMode === 'edit') {
      const topDeckSong = runtime.horizontalBrowseDecks.topSong
      if (topDeckSong) return resolvePlayingRowKeys(topDeckSong)[0] || ''
    }
    const playingSong = runtime.playingData.playingSong
    if (!playingSong) return ''
    return resolvePlayingRowKeys(playingSong)[0] || ''
  })
  const currentPlayingIndex = computed(() => {
    const rowKey = currentPlayingRowKey.value
    if (!rowKey) return -1
    return songsAreaState.songInfoArr.findIndex((song) => getRowKey(song) === rowKey)
  })
  const showScrollToPlaying = computed(() => {
    return (
      runtime.mainWindowBrowseMode !== 'horizontal' &&
      viewState.value === 'list' &&
      currentPlayingIndex.value >= 0
    )
  })

  let lastScroll: { list: string; row: string; index: number } | undefined
  const onRename = (patch: LibraryRenamePatch) => {
    if (lastScroll) lastScroll.row = patch.path(lastScroll.row)
  }
  emitter.on('library/directory-renamed', onRename)
  onScopeDispose(() => emitter.off('library/directory-renamed', onRename))

  watch(
    () =>
      runtime.setting.autoScrollToCurrentSong
        ? ([
            songsAreaState.songListUUID,
            currentPlayingRowKey.value,
            currentPlayingIndex.value
          ] as const)
        : null,
    (target) => {
      if (!target) {
        lastScroll = undefined
        return
      }
      const [list, row, index] = target
      if (index < 0 || runtime.playingData.playingSongListUUID !== list) return
      if (lastScroll?.list === list && lastScroll.row === row && lastScroll.index === index) return
      lastScroll = { list, row, index }
      scrollToIndexIfNeeded(index)
    },
    { flush: 'post' }
  )

  const handleScrollToPlaying = () => {
    if (currentPlayingIndex.value < 0) return
    scrollToIndex(currentPlayingIndex.value)
  }

  return {
    playingSongFilePathForRows,
    playingSongFilePathsForRows,
    harmonicReferenceKeyForRows,
    showScrollToPlaying,
    handleScrollToPlaying
  }
}
