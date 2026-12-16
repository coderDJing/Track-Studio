import { computed, ref, watch, type MaybeRefOrGetter, toValue } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import rightClickMenu from '@renderer/components/rightClickMenu'
import sortManualIconAsset from '@renderer/assets/librarySortManual.svg?asset'
import sortNameAscIconAsset from '@renderer/assets/librarySortNameAsc.svg?asset'
import sortNameDescIconAsset from '@renderer/assets/librarySortNameDesc.svg?asset'
import sortCountAscIconAsset from '@renderer/assets/librarySortCountAsc.svg?asset'
import sortCountDescIconAsset from '@renderer/assets/librarySortCountDesc.svg?asset'
import {
  buildLibraryTreeSortMenuArr,
  getLibraryTreeSortRule,
  hasCompleteLibraryTreeTrackCounts,
  libraryTreeSortRuleLabelKey,
  libraryTreeSortRuleVersion,
  libraryTreeTrackCountVersion,
  prefetchLibraryTreeTrackCounts,
  resolveLibraryTreeSortRuleFromMenuName,
  setLibraryTreeSortRule,
  sortLibraryTreeChildren,
  type LibraryTreeSortRule
} from '@renderer/utils/libraryTreeSort'
import type { IDir } from 'src/types/globals'

const SORT_ICON_BY_RULE: Record<LibraryTreeSortRule, string> = {
  manual: sortManualIconAsset,
  nameAsc: sortNameAscIconAsset,
  nameDesc: sortNameDescIconAsset,
  countAsc: sortCountAscIconAsset,
  countDesc: sortCountDescIconAsset
}

/**
 * 歌单树显示排序：规则按库共享，歌单区与选择歌单 dialog 使用同一套交互。
 * forceManual / reverseChildren 仅用于回收站这类特殊视图。
 */
export function useLibraryTreeSortUi(options: {
  libraryName: MaybeRefOrGetter<string>
  libraryRoot: MaybeRefOrGetter<IDir | null | undefined>
  isActive?: MaybeRefOrGetter<boolean>
  forceManual?: MaybeRefOrGetter<boolean>
  reverseChildren?: MaybeRefOrGetter<boolean>
}) {
  const runtime = useRuntimeStore()
  const libraryName = computed(() => String(toValue(options.libraryName) || ''))
  const libraryRoot = computed(() => toValue(options.libraryRoot) || null)
  const isActive = computed(
    () => options.isActive === undefined || Boolean(toValue(options.isActive))
  )
  const forceManual = computed(() => Boolean(toValue(options.forceManual)))
  const reverseChildren = computed(() => Boolean(toValue(options.reverseChildren)))

  const currentSortRule = computed(() => {
    void libraryTreeSortRuleVersion.value
    return forceManual.value ? 'manual' : getLibraryTreeSortRule(libraryName.value)
  })
  const isManualSort = computed(() => currentSortRule.value === 'manual')
  const sortButtonBubbleTitle = computed(() =>
    t(libraryTreeSortRuleLabelKey(currentSortRule.value))
  )
  const showSortButton = computed(() => !forceManual.value)
  const sortIconMaskStyle = computed(() => ({
    '--sort-icon-mask': `url("${SORT_ICON_BY_RULE[currentSortRule.value]}")`
  }))
  const isCountSortRule = computed(
    () => currentSortRule.value === 'countAsc' || currentSortRule.value === 'countDesc'
  )

  const displayedChildren = computed(() => {
    const children = libraryRoot.value?.children
    if (!children) return []
    if (reverseChildren.value) return [...children].reverse()
    // 依赖曲目数缓存版本，确保 count 规则在预取完成后重排
    void libraryTreeTrackCountVersion.value
    return sortLibraryTreeChildren(children, currentSortRule.value)
  })

  const buildPlaylistTreeSignature = (root?: IDir | null): string => {
    if (!root) return ''
    const parts: string[] = []
    const walk = (node?: IDir | null) => {
      if (!node) return
      if (node.type === 'songList' || node.type === 'setList' || node.type === 'mixtapeList') {
        parts.push(`${node.uuid}:${String(node.dirName || '').trim()}`)
      }
      if (node.children?.length) {
        for (const child of node.children) walk(child)
      }
    }
    walk(root)
    return parts.join('|')
  }

  const playlistTreeSignature = computed(() => buildPlaylistTreeSignature(libraryRoot.value))

  /**
   * 按曲目数排序且尚无完整数量数据时，先在批量预取期间不渲染列表：
   * 否则会先按手动序闪一帧、再随统计结果整体重排。
   * 预取结束后（无论成功、失败或部分目录缺失）一律放行，避免永久卡在加载态。
   */
  const isAwaitingTrackCounts = ref(false)
  let prefetchSeq = 0
  const clearAwaitingIfReady = () => {
    if (
      !isActive.value ||
      forceManual.value ||
      !isCountSortRule.value ||
      hasCompleteLibraryTreeTrackCounts(libraryRoot.value)
    ) {
      isAwaitingTrackCounts.value = false
    }
  }

  watch(
    () =>
      [
        libraryName.value,
        isActive.value,
        currentSortRule.value,
        playlistTreeSignature.value,
        runtime.setting.showPlaylistTrackCount
      ] as const,
    () => {
      const seq = ++prefetchSeq
      if (!isActive.value || forceManual.value) {
        isAwaitingTrackCounts.value = false
        return
      }
      const root = libraryRoot.value
      const shouldWaitForCountSort =
        isCountSortRule.value && Boolean(root) && !hasCompleteLibraryTreeTrackCounts(root)
      isAwaitingTrackCounts.value = shouldWaitForCountSort
      // 数量徽标和按数量排序都依赖这份数据，统一走一次批量预取
      if (!isCountSortRule.value && !runtime.setting.showPlaylistTrackCount) return
      if (!root) return
      void prefetchLibraryTreeTrackCounts(root).finally(() => {
        if (seq !== prefetchSeq) return
        isAwaitingTrackCounts.value = false
      })
    },
    { immediate: true }
  )

  watch(
    () => [libraryTreeTrackCountVersion.value, currentSortRule.value] as const,
    () => {
      clearAwaitingIfReady()
    }
  )

  const openSortMenu = async (event: MouseEvent) => {
    if (forceManual.value) return
    const button = event.currentTarget
    const rect =
      event.detail === 0 && button instanceof HTMLButtonElement
        ? button.getBoundingClientRect()
        : null
    const result = await rightClickMenu({
      menuArr: buildLibraryTreeSortMenuArr(currentSortRule.value),
      clickEvent: rect
        ? new MouseEvent('click', { clientX: rect.left, clientY: rect.bottom })
        : event
    })
    if (result === 'cancel') return
    const nextRule = resolveLibraryTreeSortRuleFromMenuName(result.menuName)
    if (!nextRule) return
    setLibraryTreeSortRule(libraryName.value, nextRule)
    if ((nextRule === 'countAsc' || nextRule === 'countDesc') && libraryRoot.value) {
      void prefetchLibraryTreeTrackCounts(libraryRoot.value)
    }
  }

  return {
    currentSortRule,
    isManualSort,
    showSortButton,
    sortButtonBubbleTitle,
    sortIconMaskStyle,
    displayedChildren,
    isAwaitingTrackCounts,
    openSortMenu
  }
}
