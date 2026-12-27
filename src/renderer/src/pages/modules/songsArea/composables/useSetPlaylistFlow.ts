import { computed } from 'vue'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'

type FlowRuntime = Pick<
  ReturnType<typeof useRuntimeStore>,
  'activeMenuUUID' | 'focusArea' | 'selectedPlaylistIds' | 'songDragSuppressClickUntilMs'
>

export function useSetPlaylistFlow(params: {
  enabled: () => boolean
  runtime: FlowRuntime
  songsAreaState: ISongsAreaPaneRuntimeState
  activatePaneIfNeeded: () => void
  cancelPendingRepeatSingleClickDeselect: () => void
  cancelPendingShiftSelect: () => void
  scrollToIndexIfNeeded: (index: number) => void
  flash: (id: string) => void
  songDblClick: (song: ISongInfo, event: MouseEvent) => Promise<void> | void
}) {
  const { runtime, songsAreaState } = params
  // 只使用筛选后的行，表头的临时排序不改变演出曲序。
  const flowSongs = computed(() => {
    if (!params.enabled()) return []
    const rows = songsAreaState.songInfoArr
    const order = (row: ISongInfo) => row.playlistTrackNumber ?? Infinity
    for (let i = 1; i < rows.length; i++) {
      if (order(rows[i - 1]) > order(rows[i])) {
        return [...rows].sort((a, b) => order(a) - order(b))
      }
    }
    return rows
  })

  // 同一文件可以出现在 SET 的多个位置。点击时用最新表格重新查找，避免改变筛选或误选另一行。
  function visibleIndex(id: string) {
    if (!id || !params.enabled() || runtime.songDragSuppressClickUntilMs > Date.now()) return -1
    return songsAreaState.songInfoArr.findIndex((song) => song.setItemId === id)
  }

  function selectFlowSong(id: string) {
    const index = visibleIndex(id)
    if (index < 0) return
    params.activatePaneIfNeeded()
    params.cancelPendingRepeatSingleClickDeselect()
    params.cancelPendingShiftSelect()
    runtime.activeMenuUUID = ''
    runtime.focusArea = 'songsArea'
    runtime.selectedPlaylistIds = []
    songsAreaState.selectedSongFilePath = [id]
    params.scrollToIndexIfNeeded(index)
    params.flash(id)
  }

  function activateFlowSong(id: string, event: MouseEvent) {
    const index = visibleIndex(id)
    if (index < 0) return
    const song = songsAreaState.songInfoArr[index]
    if (song.fileMissing) return
    params.activatePaneIfNeeded()
    return params.songDblClick(song, event)
  }

  return { flowSongs, selectFlowSong, activateFlowSong }
}
