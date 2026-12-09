import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import {
  isSongCartDrag,
  setSongCartPaneInsert,
  songCartDragSession
} from '@renderer/utils/songCart/songCartDragOut'

/** 拖着购物车里的歌经过可排序列表行时，算出 2px 插入线的位置并同步给窗格落放处理。 */
export function useSongCartRowInsert(options: {
  rowsRoot: Ref<HTMLElement | null>
  viewportElement: Ref<HTMLElement | null>
  rowHeight: Ref<number>
  scrollLeft: Ref<number>
  songs: Ref<ISongInfo[]>
  sourceSongListUUID: ComputedRef<string>
  reorderEnabled: ComputedRef<boolean>
  ghostIndicatorStyle: ComputedRef<Record<string, string> | null>
}) {
  const cartInsertIndex = ref<number | null>(null)
  watch(songCartDragSession, (session) => {
    if (!session) cartInsertIndex.value = null
  })

  const indicatorStyle = computed<Record<string, string> | null>(() => {
    if (options.ghostIndicatorStyle.value) return options.ghostIndicatorStyle.value
    if (cartInsertIndex.value === null || !options.reorderEnabled.value) return null
    const rh = Math.max(1, options.rowHeight.value || 30)
    const totalHeight = Math.max(rh, options.songs.value.length * rh)
    const clampedY = Math.max(2, Math.min(totalHeight - 2, cartInsertIndex.value * rh))
    const leftPx = Math.max(0, Math.round(options.scrollLeft.value || 0))
    const viewWidth =
      options.viewportElement.value?.clientWidth || options.rowsRoot.value?.clientWidth || 0
    return {
      top: `${Math.round(clampedY)}px`,
      left: `${leftPx}px`,
      width: viewWidth > 0 ? `${viewWidth}px` : '100%'
    }
  })

  const handleCartDragOver = (event: DragEvent): boolean => {
    if (!isSongCartDrag()) return false
    if (options.reorderEnabled.value && options.rowsRoot.value) {
      const rh = Math.max(1, options.rowHeight.value || 30)
      const rowsTop = options.rowsRoot.value.getBoundingClientRect().top
      const raw = Math.max(
        0,
        Math.min(options.songs.value.length, Math.round((event.clientY - rowsTop) / rh))
      )
      cartInsertIndex.value = raw
      setSongCartPaneInsert(options.sourceSongListUUID.value, raw)
    } else {
      cartInsertIndex.value = null
      setSongCartPaneInsert(options.sourceSongListUUID.value, null)
    }
    return true
  }

  return {
    activeInsertIndicatorStyle: indicatorStyle,
    handleCartDragOver
  }
}
