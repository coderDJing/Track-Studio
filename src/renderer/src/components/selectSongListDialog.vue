<script setup lang="ts">
import PlaylistCollapseButton from '@renderer/components/PlaylistCollapseButton.vue'
import PlaylistSearchClearButton from './PlaylistSearchClearButton.vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import {
  onMounted,
  onUnmounted,
  ref,
  watch,
  computed,
  ComputedRef,
  useTemplateRef,
  nextTick,
  type PropType,
  type ComponentPublicInstance
} from 'vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import dialogLibraryItem from '@renderer/components/dialogLibraryItem/index.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { v4 as uuidV4 } from 'uuid'
import hotkeys from 'hotkeys-js'
import listIconAsset from '@renderer/assets/listIcon.svg?asset'
import { t, toLibraryDisplayName } from '@renderer/utils/translate'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import emitter from '../utils/mitt'
import type { IDir, IMenu } from 'src/types/globals'
import { handleLibraryAreaEmptySpaceDrop } from '../utils/dragUtils'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import { useLibraryTreeSortUi } from '@renderer/composables/useLibraryTreeSortUi'
import {
  isLibraryTreeManualSort,
  libraryTreeTrackCountVersion
} from '@renderer/utils/libraryTreeSort'
import {
  buildVisibleCombinedNavList,
  handlePlaylistSearchKey,
  collectDialogSongLists,
  filterSongListsByKeyword,
  isDialogListNode,
  loadRecentDialogSelectedSongListUUIDs,
  persistRecentDialogSelectedSongListUUIDs,
  resolveDialogNavIndexByUUID,
  resolveDialogNavMove,
  type DialogNavItem
} from '@renderer/components/selectSongListDialogNav'
import {
  resolveLibraryTransferActionLabelKey,
  type LibraryTransferActionMode,
  type LibraryTransferTarget
} from '@renderer/utils/libraryTransfer'
const shell = useTemplateRef<HTMLElement>('shell')
useConfirmDialogPresence()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const emits = defineEmits(['cancel', 'confirm'])
let closing = false
const cancel = () => {
  if (closing) return
  closing = true
  closeWithAnimation(() => emits('cancel'))
}
// 禁止打开弹窗时自动聚焦到搜索框（属于负优化）：焦点落在 <input> 里会吞掉 W / S / E 等
// 高频单键导航与确认快捷键，这里必须让默认焦点留在弹窗容器 shell 上，仅在用户主动点搜索框时聚焦。
const { titleId: uuid, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)
const props = defineProps({
  libraryName: {
    type: String,
    default: 'FilterLibrary'
  },
  actionMode: {
    type: String as PropType<LibraryTransferActionMode>,
    default: 'move'
  },
  dialogTitle: String,
  confirmLabel: String
})
const isMixtapeDialog = computed(() => props.libraryName === 'MixtapeLibrary')
const isSetDialog = computed(() => props.libraryName === 'SetLibrary')
const isDialogListType = (node?: IDir | null) => isDialogListNode(node, props.libraryName)

const runtime = useRuntimeStore()
runtime.activeMenuUUID = ''
runtime.selectSongListDialogShow = true
// 选择区域，提前声明，便于初始化时设为 recent
const selectedArea = ref<'recent' | 'tree' | ''>('')
const setDestinationNotice = ref('')
const verifyingSetDestination = ref(false)
const creatingPlaylist = ref(false)
const confirmBusy = computed(
  () =>
    creatingPlaylist.value || verifyingSetDestination.value || Boolean(runtime.creatingSongListUUID)
)
let flashTimer: ReturnType<typeof setInterval> | null = null
// 歌单筛选关键词（仅匹配歌单名）
const playlistSearch = ref('')
let recentDialogSelectedSongListUUID = loadRecentDialogSelectedSongListUUIDs(
  props.libraryName,
  runtime.setting.recentDialogSelectedSongListMaxCount ?? 10
)
let index = 0
if (recentDialogSelectedSongListUUID.length !== 0) {
  runtime.dialogSelectedSongListUUID = recentDialogSelectedSongListUUID[index]
  selectedArea.value = 'recent'
}

const recentSongListArr = ref<IDir[]>([])
// 最近使用歌单的曲目数量缓存
const recentCounts = ref<Record<string, number>>({})
type PreventableEvent = {
  preventDefault?: () => void
}
let delRecentDialogSelectedSongListUUID: string[] = []
watch(
  () => runtime.libraryTree,
  () => {
    recentSongListArr.value = []
    delRecentDialogSelectedSongListUUID = []
    for (let uuid of recentDialogSelectedSongListUUID) {
      let obj = libraryUtils.getLibraryTreeByUUID(uuid)
      if (obj === null) {
        delRecentDialogSelectedSongListUUID.push(uuid)
      }
      if (obj) {
        recentSongListArr.value.push(obj)
        // 异步刷新数量
        if (runtime.setting.showPlaylistTrackCount && obj.type === 'songList') {
          const path = libraryUtils.findDirPathByUuid(obj.uuid)
          window.electron.ipcRenderer
            .invoke('getSongListTrackCount', path)
            .then((count: number | null) => {
              if (typeof count === 'number' && Number.isFinite(count)) {
                recentCounts.value[obj.uuid] = count
              }
            })
            .catch(() => undefined)
        }
      }
    }
    if (delRecentDialogSelectedSongListUUID.length !== 0) {
      recentDialogSelectedSongListUUID = recentDialogSelectedSongListUUID.filter(
        (item) => delRecentDialogSelectedSongListUUID.indexOf(item) === -1
      )
      persistRecentDialogSelectedSongListUUIDs(props.libraryName, recentDialogSelectedSongListUUID)
    }
  },
  { deep: true, immediate: true }
)

const libraryData: ComputedRef<IDir> = computed(() => {
  let filtrateLibraryUUID: string | undefined
  if (runtime.libraryTree && runtime.libraryTree.children) {
    filtrateLibraryUUID = runtime.libraryTree.children.find(
      (element) => element.type === 'library' && element.dirName === props.libraryName
    )?.uuid
  }
  if (filtrateLibraryUUID === undefined) {
    throw new Error(`filtrateLibraryUUID error for libraryName ${props.libraryName}`)
  }
  let data = libraryUtils.getLibraryTreeByUUID(filtrateLibraryUUID)
  if (data === null) {
    throw new Error(`libraryData error: could not find library with UUID ${filtrateLibraryUUID}`)
  }
  return data
})
const {
  currentSortRule,
  isManualSort,
  showSortButton,
  sortButtonBubbleTitle,
  sortIconMaskStyle,
  displayedChildren,
  isAwaitingTrackCounts,
  openSortMenu
} = useLibraryTreeSortUi({
  libraryName: () => props.libraryName,
  libraryRoot: libraryData
})
const dialogTreeVersion = ref(0)
watch(
  () => runtime.libraryTree,
  () => {
    dialogTreeVersion.value++
  },
  { deep: false }
)

// 扁平化当前库下的全部歌单（不关心折叠状态）
const allSongListArr = computed<IDir[]>(() => {
  void libraryTreeTrackCountVersion.value
  const lists = collectDialogSongLists(libraryData.value, props.libraryName, currentSortRule.value)
  return isSetDialog.value
    ? lists.filter((item) => item.dirName && item.uuid !== runtime.creatingSongListUUID)
    : lists
})

// 组合“最近使用歌单”+“全部歌单”（保留重复项，便于在两个区域都可停留）
const visibleCombinedNavList = computed<DialogNavItem[]>(() =>
  buildVisibleCombinedNavList(
    recentSongListArr.value,
    allSongListArr.value,
    String(playlistSearch.value || '')
  )
)

// 当前选择所在区域，用于避免重复高亮（已提前声明）

// 当前在组合列表中的索引
const navIndex = ref<number>(-1)
const syncNavIndexByUUID = () => {
  const list = visibleCombinedNavList.value || []
  navIndex.value = resolveDialogNavIndexByUUID(
    list,
    runtime.dialogSelectedSongListUUID,
    selectedArea.value
  )
}

// 统一的上下移动处理，供热键与输入框箭头键共用
const moveSelection = (direction: 1 | -1) => {
  const list = visibleCombinedNavList.value || []
  if (list.length === 0) return
  navIndex.value = resolveDialogNavMove(navIndex.value, direction, list.length)
  const target = list[navIndex.value]
  selectedArea.value = target.area
  runtime.dialogSelectedSongListUUID = target.uuid
}
const handleMoveDown = (e?: PreventableEvent | null) => {
  try {
    e?.preventDefault?.()
  } catch {}
  moveSelection(1)
}
const handleMoveUp = (e?: PreventableEvent | null) => {
  try {
    e?.preventDefault?.()
  } catch {}
  moveSelection(-1)
}
const resolveTemplateElement = (
  value: Element | ComponentPublicInstance | null
): HTMLElement | null => {
  if (value instanceof HTMLElement) return value
  if (!value || typeof value !== 'object' || !('$el' in value)) return null
  return value.$el instanceof HTMLElement ? value.$el : null
}

watch(
  () => [
    visibleCombinedNavList.value.length,
    runtime.dialogSelectedSongListUUID,
    selectedArea.value
  ],
  () => {
    syncNavIndexByUUID()
  },
  { immediate: true }
)

// 当没有“最近使用”时，初始高亮定位到“全部歌单”的第一个
watch(
  () => allSongListArr.value.length,
  (len) => {
    if (len > 0 && runtime.dialogSelectedSongListUUID === '') {
      runtime.dialogSelectedSongListUUID = allSongListArr.value[0].uuid
      selectedArea.value = 'tree'
      syncNavIndexByUUID()
    }
  },
  { immediate: true }
)

// libraryData 已提前定义

const sortButtonRef = useTemplateRef<HTMLButtonElement>('sortButtonRef')
const searchInputRef = useTemplateRef<HTMLInputElement>('searchInputRef')
useSearchFocusTarget({
  getInput: () => searchInputRef.value,
  scope: uuid,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})

const libraryTitleText = computed(() => toLibraryDisplayName(libraryData.value.dirName))
const dialogTitleText = computed(() => {
  if (props.dialogTitle) return props.dialogTitle
  if (
    props.libraryName !== 'FilterLibrary' &&
    props.libraryName !== 'CuratedLibrary' &&
    props.libraryName !== 'SetLibrary' &&
    props.libraryName !== 'MixtapeLibrary'
  ) {
    return libraryTitleText.value
  }
  return t(
    resolveLibraryTransferActionLabelKey(
      props.libraryName as LibraryTransferTarget,
      props.actionMode
    )
  )
})
const confirmActionText = computed(() => {
  if (props.confirmLabel) return props.confirmLabel
  if (props.libraryName === 'MixtapeLibrary' || props.libraryName === 'SetLibrary') {
    return t('library.selectPlaylist')
  }
  return props.actionMode === 'copy' ? t('common.copy') : t('common.move')
})
const listIcon = listIconAsset

const buildMenuItems = (): IMenu[] => {
  if (isMixtapeDialog.value) {
    return [{ menuName: 'library.createMixtape' }, { menuName: 'library.createFolder' }]
  }
  if (isSetDialog.value) {
    return [{ menuName: 'library.createSetPlaylist' }, { menuName: 'library.createSetFolder' }]
  }
  return [{ menuName: 'library.createPlaylist' }, { menuName: 'library.createFolder' }]
}
const menuArr = ref([buildMenuItems()])
const contextmenuEvent = async (event: MouseEvent) => {
  if (!libraryData.value) return
  menuArr.value = [buildMenuItems()]
  let result = await rightClickMenu({ menuArr: menuArr.value, clickEvent: event })
  if (result !== 'cancel') {
    if (
      result.menuName == 'library.createPlaylist' ||
      result.menuName == 'library.createSetPlaylist'
    ) {
      const newUuid = uuidV4()
      libraryData.value.children = libraryData.value.children || []
      libraryData.value.children.unshift({
        uuid: newUuid,
        type: result.menuName == 'library.createSetPlaylist' ? 'setList' : 'songList',
        dirName: ''
      })
      runtime.dialogSelectedSongListUUID = ''
      selectedArea.value = 'tree'
    } else if (result.menuName == 'library.createMixtape') {
      const newUuid = uuidV4()
      libraryData.value.children = libraryData.value.children || []
      libraryData.value.children.unshift({
        uuid: newUuid,
        type: 'mixtapeList',
        dirName: ''
      })
      runtime.dialogSelectedSongListUUID = newUuid
      selectedArea.value = 'tree'
    } else if (
      result.menuName == 'library.createFolder' ||
      result.menuName == 'library.createSetFolder'
    ) {
      libraryData.value.children = libraryData.value.children || []
      libraryData.value.children.unshift({
        uuid: uuidV4(),
        type: 'dir',
        dirName: ''
      })
    }
  }
}

const collapseButtonHandleClick = async () => {
  if (!libraryData.value) return
  emitter.emit('collapseButtonHandleClick', libraryData.value.dirName + 'Dialog')
}

// 是否显示“立即创建”按钮：当存在关键字，且当前库内没有一个歌单名称与之完全匹配时显示
const exactMatchExists = computed(() => {
  const keyword = String(playlistSearch.value || '')
    .trim()
    .toLowerCase()
  if (!keyword) return true
  return allSongListArr.value.some((x) => (x.dirName || '').toLowerCase() === keyword)
})
const showCreateNow = computed(() => {
  const keyword = String(playlistSearch.value || '').trim()
  return !!keyword && !exactMatchExists.value
})
const searchKeyword = computed(() =>
  String(playlistSearch.value || '')
    .trim()
    .toLowerCase()
)
// 最近使用只按选择时间排，不跟全部歌单的名称/数量规则
const filteredRecentSongListArr = computed(() => {
  const base = recentSongListArr.value.filter((item) => isDialogListType(item))
  return filterSongListsByKeyword(base, searchKeyword.value)
})
const filteredAllSongListArr = computed(() => {
  return filterSongListsByKeyword(allSongListArr.value, searchKeyword.value)
})
const filteredSongListUuids = computed(() => {
  if (!searchKeyword.value) return allSongListArr.value.map((item) => item.uuid)
  return filteredAllSongListArr.value.map((item) => item.uuid)
})

// 立即以关键字作为名称在根层级创建歌单，并置顶；在对话框中仅高亮不触发确认
const createNow = async () => {
  if (
    !libraryData.value ||
    creatingPlaylist.value ||
    (isSetDialog.value && runtime.creatingSongListUUID)
  ) {
    return
  }
  const name = String(playlistSearch.value || '').trim()
  if (!name) return
  const newUuid = uuidV4()
  creatingPlaylist.value = true
  setDestinationNotice.value = ''
  if (isSetDialog.value) {
    runtime.creatingSongListUUID = newUuid
  }
  // 先提升已有 order，再插入新项到首位
  for (let item of libraryData.value.children || []) {
    if (item.order) item.order++
  }
  libraryData.value.children = libraryData.value.children || []
  libraryData.value.children.unshift({
    uuid: newUuid,
    type: isMixtapeDialog.value ? 'mixtapeList' : isSetDialog.value ? 'setList' : 'songList',
    dirName: name,
    order: 1,
    children: []
  } as IDir)
  let success = false
  try {
    success = await libraryUtils.diffLibraryTreeExecuteFileOperation()
  } catch (error) {
    console.error('Failed to create playlist in dialog', error)
  } finally {
    creatingPlaylist.value = false
    if (runtime.creatingSongListUUID === newUuid) runtime.creatingSongListUUID = ''
  }
  if (!success || closing) {
    if (!closing) {
      setDestinationNotice.value = isSetDialog.value
        ? 'library.setDestinationCreateFailed'
        : 'common.error'
    }
    return
  }
  // 在选择对话框内：高亮但不触发双击确认
  runtime.dialogSelectedSongListUUID = newUuid
  selectedArea.value = 'tree'
  // 创建完成后清空搜索
  playlistSearch.value = ''
}

const dragApproach = ref('')
const dragover = (e: DragEvent) => {
  if (!isLibraryTreeManualSort(props.libraryName)) {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    dragApproach.value = ''
    return
  }
  if (e.dataTransfer === null) {
    throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
  }
  if (runtime.dragItemData === null) {
    e.dataTransfer.dropEffect = 'none'
    return
  }
  e.dataTransfer.dropEffect = 'move'
  dragApproach.value = 'top'
}
const dragenter = (e: DragEvent) => {
  if (!isLibraryTreeManualSort(props.libraryName)) {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    dragApproach.value = ''
    return
  }
  if (e.dataTransfer === null) {
    throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
  }
  if (runtime.dragItemData === null) {
    e.dataTransfer.dropEffect = 'none'
    return
  }
  e.dataTransfer.dropEffect = 'move'
  dragApproach.value = 'top'
}
const dragleave = (e?: DragEvent) => {
  if (runtime.dragItemData === null) {
    return
  }
  if (
    e &&
    e.currentTarget instanceof HTMLElement &&
    e.relatedTarget instanceof Node &&
    e.currentTarget.contains(e.relatedTarget)
  ) {
    return
  }
  dragApproach.value = ''
}
const drop = async () => {
  if (!isLibraryTreeManualSort(props.libraryName)) {
    runtime.dragItemData = null
    return
  }
  if (runtime.dragItemData === null || !libraryData.value) {
    return
  }
  dragApproach.value = ''
  try {
    await handleLibraryAreaEmptySpaceDrop(runtime.dragItemData, libraryData.value)
  } catch (error) {
    console.error('Drop operation failed:', error)
  } finally {
    runtime.dragItemData = null
  }
}
onMounted(() => {
  hotkeys('s', uuid, () => {
    handleMoveDown()
  })
  hotkeys('w', uuid, () => {
    handleMoveUp()
  })
  // 兼容上下方向键
  hotkeys('down', uuid, (e) => {
    handleMoveDown(e)
  })
  hotkeys('up', uuid, (e) => {
    handleMoveUp(e)
  })
  // 在对话框内统一使用 F2 触发重命名，避免与 Enter 确认冲突
  hotkeys('f2', uuid, (e) => {
    try {
      e.preventDefault()
      const target = runtime.dialogSelectedSongListUUID
      if (target) emitter.emit('dialog/trigger-rename', target)
      return false
    } catch {}
  })
  hotkeys('E,Enter', uuid, (event) => {
    if (!event.repeat && !event.isComposing && event.keyCode !== 229) confirmHandle()
    return false
  })
  hotkeys('Esc', uuid, (event) => {
    if (!event.repeat && !event.isComposing && event.keyCode !== 229) cancel()
    return false
  })
  // 不要在这里自动 focus searchInputRef：打开选择歌单弹窗时自动聚焦搜索框是负优化，
  // 会导致 W / S / E 等快捷键被输入框拦截失效；用户需要搜索时再手动点击搜索框。
})
onUnmounted(() => {
  closing = true
  clearFlashTimer()
  runtime.dialogSelectedSongListUUID = ''
  runtime.selectSongListDialogShow = false
})

const flashArea = ref('')
const clearFlashTimer = () => {
  if (flashTimer !== null) {
    clearInterval(flashTimer)
    flashTimer = null
  }
}
const flashBorder = (flashAreaName: string) => {
  clearFlashTimer()
  flashArea.value = flashAreaName
  let count = 0
  flashTimer = setInterval(() => {
    count++
    if (count >= 3) {
      clearFlashTimer()
      flashArea.value = ''
    }
  }, 500)
}

watch(confirmBusy, (busy) => {
  if (!busy) return
  void nextTick(() => {
    const active = typeof document !== 'undefined' ? document.activeElement : null
    if (!active || !shell.value?.contains(active)) {
      shell.value?.focus({ preventScroll: true })
    }
  })
})

const confirmHandle = async () => {
  if (closing || confirmBusy.value) return
  const selectedUuid = runtime.dialogSelectedSongListUUID
  const selectionVisible =
    !searchKeyword.value || filteredSongListUuids.value.includes(selectedUuid)
  const selected = libraryUtils.getLibraryTreeByUUID(selectedUuid)
  if (
    !selectedUuid ||
    !selectionVisible ||
    !selected ||
    !isDialogListType(selected) ||
    !selected.dirName
  ) {
    if (!flashArea.value) {
      flashBorder('selectSongList')
    }
  } else {
    if (isSetDialog.value) {
      const selectedPath = libraryUtils.findDirPathByUuid(selectedUuid)
      verifyingSetDestination.value = true
      let exists: boolean
      try {
        exists = await window.electron.ipcRenderer.invoke(
          'dirPathExists',
          selectedPath,
          selectedUuid
        )
      } catch (error) {
        if (!closing) {
          console.error('Failed to verify SET playlist', error)
          setDestinationNotice.value = 'library.setDestinationCheckFailed'
        }
        return
      } finally {
        verifyingSetDestination.value = false
      }
      if (closing || runtime.dialogSelectedSongListUUID !== selectedUuid) return
      if (!exists) {
        recentDialogSelectedSongListUUID = recentDialogSelectedSongListUUID.filter(
          (uuid) => uuid !== selectedUuid
        )
        persistRecentDialogSelectedSongListUUIDs(
          props.libraryName,
          recentDialogSelectedSongListUUID
        )
        recentSongListArr.value = recentSongListArr.value.filter(
          (item) => item.uuid !== selectedUuid
        )
        runtime.dialogSelectedSongListUUID = ''
        setDestinationNotice.value = 'library.setDestinationUnavailable'
        return
      }
    }
    if (recentDialogSelectedSongListUUID.indexOf(selectedUuid) === -1) {
      recentDialogSelectedSongListUUID.unshift(selectedUuid)
      const maxCount = runtime.setting.recentDialogSelectedSongListMaxCount ?? 10
      while (recentDialogSelectedSongListUUID.length > maxCount) {
        recentDialogSelectedSongListUUID.pop()
      }
    } else {
      recentDialogSelectedSongListUUID.unshift(
        recentDialogSelectedSongListUUID.splice(
          recentDialogSelectedSongListUUID.indexOf(selectedUuid),
          1
        )[0]
      )
      const maxCount = runtime.setting.recentDialogSelectedSongListMaxCount ?? 10
      while (recentDialogSelectedSongListUUID.length > maxCount) {
        recentDialogSelectedSongListUUID.pop()
      }
    }
    persistRecentDialogSelectedSongListUUIDs(props.libraryName, recentDialogSelectedSongListUUID)
    closing = true
    closeWithAnimation(() => emits('confirm', selectedUuid))
  }
}
const clearSearch = () => {
  playlistSearch.value = ''
  searchInputRef.value?.focus()
}
const clearSearchIfNonEmpty = () => {
  if (!playlistSearch.value) return false
  clearSearch()
  return true
}

const handleSearchEnter = () => {
  if (!searchKeyword.value) {
    confirmHandle()
    return
  }
  syncNavIndexByUUID()
  const list = visibleCombinedNavList.value
  const target = list[navIndex.value] ?? list[0]
  if (!target) {
    createNow()
    searchInputRef.value?.blur()
    return
  }
  runtime.dialogSelectedSongListUUID = target.uuid
  selectedArea.value = target.area
  syncNavIndexByUUID()
  searchInputRef.value?.blur()
}

// 依据选择的 UUID 判定当前高亮区域（用户通过鼠标点击树或最近区时生效）
watch(
  () => runtime.dialogSelectedSongListUUID,
  (val) => {
    if (!val) {
      selectedArea.value = ''
      navIndex.value = -1
      return
    }
    setDestinationNotice.value = ''
    const inRecent = recentSongListArr.value.some((x) => x.uuid === val)
    const inTree = allSongListArr.value.some((x) => x.uuid === val)
    if (inRecent && inTree) {
      // 两边都有时，保留当前区域；若无区域则默认 recent
      if (!selectedArea.value) selectedArea.value = 'recent'
    } else if (inRecent) {
      selectedArea.value = 'recent'
    } else if (inTree) {
      selectedArea.value = 'tree'
    } else {
      selectedArea.value = ''
    }
    syncNavIndexByUUID()
  }
)

// --- 保持选中项可见：对“最近使用”区域进行滚动 ---
// 记录最近区每一行元素的引用
const recentRowRefs = new Map<string, HTMLElement>()
const setRecentRowRef = (uuid: string, el: Element | ComponentPublicInstance | null) => {
  const resolved = resolveTemplateElement(el)
  if (resolved) recentRowRefs.set(uuid, resolved)
  else recentRowRefs.delete(uuid)
}

// 当选中项或区域变化时，如果处于“recent”区域，滚动到可见
watch(
  [
    () => runtime.dialogSelectedSongListUUID,
    () => selectedArea.value,
    () => recentSongListArr.value.length
  ],
  async () => {
    if (selectedArea.value === 'recent' && runtime.dialogSelectedSongListUUID) {
      await nextTick()
      try {
        recentRowRefs
          .get(runtime.dialogSelectedSongListUUID)
          ?.scrollIntoView?.({ block: 'nearest' })
      } catch {}
    }
  },
  { immediate: true }
)
</script>
<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="content inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @contextmenu.stop="contextmenuEvent"
    >
      <div
        v-if="libraryData"
        :id="uuid"
        class="unselectable libraryTitle dialog-title dialog-header"
      >
        <div class="collapseButtonPlaceholder"></div>
        <span>{{ dialogTitleText }}</span>
        <div class="collapseButtonWrapper">
          <PlaylistCollapseButton @collapse="collapseButtonHandleClick" />
        </div>
      </div>
      <div class="dialog-body">
        <!-- 顶部筛选输入框 -->
        <div class="librarySearchWrapper">
          <div class="searchRow">
            <div class="searchInputWrapper">
              <input
                ref="searchInputRef"
                v-model="playlistSearch"
                class="searchInput"
                :placeholder="t('playlist.searchPlaylists')"
                @keydown="
                  handlePlaylistSearchKey(
                    $event,
                    moveSelection,
                    handleSearchEnter,
                    cancel,
                    clearSearchIfNonEmpty
                  )
                "
              />
              <PlaylistSearchClearButton v-if="playlistSearch" @clear="clearSearch" />
            </div>
            <button
              type="button"
              @keydown.enter.stop
              v-if="showCreateNow"
              class="createNowBtn"
              :disabled="creatingPlaylist"
              @click="createNow"
            >
              {{ t('playlist.createNow') }}
            </button>
          </div>
        </div>
        <div
          v-if="libraryData?.children?.length"
          class="unselectable libraryArea flashing-border"
          :class="{ 'is-flashing': flashArea == 'selectSongList' }"
        >
          <OverlayScrollbarsComponent
            :options="{
              scrollbars: {
                autoHide: 'leave' as const,
                autoHideDelay: 50,
                clickScroll: true
              } as const,
              overflow: {
                x: 'hidden',
                y: 'scroll'
              } as const
            }"
            element="div"
            style="height: 100%; width: 100%"
            defer
          >
            <div class="sectionStack">
              <div
                v-if="filteredRecentSongListArr.length > 0"
                class="sectionCard sectionCard--recent"
              >
                <div class="sectionHeader">
                  <div class="sectionTitle">
                    <span class="sectionAccent sectionAccent--recent"></span>
                    <span>{{ t('library.recentlyUsed') }}</span>
                  </div>
                </div>
                <div class="sectionBody">
                  <div
                    v-for="item of filteredRecentSongListArr"
                    :key="item.uuid"
                    :ref="(el) => setRecentRowRef(item.uuid, el)"
                    :class="{
                      selectedDir:
                        selectedArea === 'recent' && item.uuid == runtime.dialogSelectedSongListUUID
                    }"
                    class="recentLibraryItem"
                    @click="
                      ((runtime.dialogSelectedSongListUUID = item.uuid), (selectedArea = 'recent'))
                    "
                    @dblclick="confirmHandle()"
                  >
                    <div
                      style="
                        width: 20px;
                        justify-content: center;
                        align-items: center;
                        display: flex;
                      "
                    >
                      <img
                        class="songlist-icon"
                        style="width: 13px; height: 13px"
                        :src="listIcon"
                      />
                    </div>
                    <div class="nameRow">
                      <bubbleBoxTrigger
                        tag="span"
                        class="nameText"
                        :title="item.dirName"
                        only-when-overflow
                      >
                        {{ item.dirName }}
                      </bubbleBoxTrigger>
                      <span
                        v-if="
                          runtime.setting.showPlaylistTrackCount &&
                          item.type === 'songList' &&
                          typeof recentCounts[item.uuid] === 'number'
                        "
                        class="countBadge"
                        >{{ recentCounts[item.uuid] }}</span
                      >
                    </div>
                  </div>
                </div>
              </div>
              <div class="sectionCard sectionCard--all">
                <div class="sectionHeader">
                  <div class="sectionTitle">
                    <span class="sectionAccent sectionAccent--all"></span>
                    <span>{{ t('library.allPlaylists') }}</span>
                  </div>
                  <div v-if="showSortButton" class="sectionHeaderActions">
                    <button
                      type="button"
                      @keydown.enter.stop
                      :aria-label="sortButtonBubbleTitle"
                      aria-haspopup="menu"
                      ref="sortButtonRef"
                      class="titleActionButton"
                      :class="{ isActive: !isManualSort }"
                      @click.stop="openSortMenu"
                    >
                      <span class="sortIcon" :style="sortIconMaskStyle"></span>
                    </button>
                    <bubbleBox :dom="sortButtonRef || undefined" :title="sortButtonBubbleTitle" />
                  </div>
                </div>
                <div class="sectionBody" role="tree">
                  <div v-if="isAwaitingTrackCounts" class="trackCountSortLoading" role="status">
                    <span class="trackCountSortLoadingSpinner" aria-hidden="true"></span>
                    <span>{{ t('common.loading') }}</span>
                  </div>
                  <template v-else>
                    <template
                      v-for="item of displayedChildren"
                      :key="`${item.uuid}-${dialogTreeVersion}`"
                    >
                      <dialogLibraryItem
                        :uuid="item.uuid"
                        :library-name="props.libraryName"
                        :filter-text="playlistSearch"
                        :suppress-highlight="selectedArea === 'recent'"
                        @dbl-click-song-list="confirmHandle()"
                        @mark-tree-selected="selectedArea = 'tree'"
                        @set-create-failed="
                          setDestinationNotice = 'library.setDestinationCreateFailed'
                        "
                      />
                    </template>
                    <div
                      class="libraryDropSpace"
                      :class="{ borderTop: dragApproach == 'top' }"
                      @dragover.stop.prevent="dragover"
                      @dragenter.stop.prevent="dragenter"
                      @drop.stop="drop"
                      @dragleave.stop="dragleave"
                    ></div>
                  </template>
                </div>
              </div>
            </div>
          </OverlayScrollbarsComponent>
        </div>
        <div
          v-else
          class="unselectable flashing-border"
          :class="{ 'is-flashing': flashArea == 'selectSongList' }"
          style="
            max-width: 300px;
            display: flex;
            justify-content: center;
            align-items: center;
            flex-grow: 1;
            min-height: 0;
          "
        >
          <span style="font-size: 12px; color: var(--text-weak)">{{
            t('library.rightClickToCreate')
          }}</span>
        </div>
      </div>

      <p v-if="setDestinationNotice" class="set-destination-notice" role="status">
        {{ t(setDestinationNotice) }}
      </p>
      <DialogActionFooter
        :action-label="confirmActionText"
        :action-disabled="confirmBusy"
        @confirm="confirmHandle"
        @cancel="cancel"
      />
    </div>
  </div>
</template>
<style lang="scss" scoped src="./selectSongListDialog.scss"></style>
