<script setup lang="ts">
import PlaylistCollapseButton from '@renderer/components/PlaylistCollapseButton.vue'
import PlaylistSearchClearButton from './PlaylistSearchClearButton.vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
  type ComponentPublicInstance
} from 'vue'
import hotkeys from 'hotkeys-js'
import listIconAsset from '@renderer/assets/listIcon.svg?asset'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import RekordboxDesktopTargetTreeItem from '@renderer/components/rekordboxDesktopTargetTreeItem.vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import {
  buildVisibleCombinedNavList,
  handlePlaylistSearchKey,
  loadRecentDialogSelectedSongListUUIDs,
  persistRecentDialogSelectedSongListUUIDs,
  resolveDialogNavIndexByUUID,
  resolveDialogNavMove,
  type DialogNavItem
} from '@renderer/components/selectSongListDialogNav'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  buildRekordboxSourceCacheKey,
  setCachedRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import { t } from '@renderer/utils/translate'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import type { IDir, IPioneerPlaylistTreeNode } from '../../../types/globals'
import type { RekordboxDesktopPlaylistWriteTarget } from '@shared/rekordboxDesktopPlaylist'
import {
  findNodeById,
  filterTreeNodes,
  flattenPlayableNodes,
  collectFolderIds,
  isWritablePlaylistNode,
  toPseudoSongList,
  normalizeKeyword
} from '@renderer/composables/rekordboxDesktop/useRekordboxTreeUtils'
import { useRekordboxDesktopActions } from '@renderer/composables/rekordboxDesktop/useRekordboxDesktopActions'
import { useRekordboxTreeDrag } from '@renderer/composables/rekordboxDesktop/useRekordboxTreeDrag'
import './rekordboxDesktopTargetDialog.scss'

type DialogPayload = {
  target: RekordboxDesktopPlaylistWriteTarget
}

type LoadTreeResult = {
  treeNodes?: IPioneerPlaylistTreeNode[]
  sourceKey?: string
  sourceRootPath?: string
}

type PreventableEvent = {
  preventDefault?: () => void
}

type PseudoSongList = IDir

const RECENT_LIBRARY_KEY = 'RekordboxDesktopLibrary'
const runtime = useRuntimeStore()
const shell = useTemplateRef<HTMLElement>('shell')
useConfirmDialogPresence()

const props = defineProps<{
  dialogTitle: string
  defaultPlaylistName: string
  trackCount?: number
  confirmCallback: (payload: DialogPayload) => void
  cancelCallback: () => void
}>()

runtime.activeMenuUUID = ''
runtime.selectSongListDialogShow = true

const { dialogVisible, closing = ref(false), closeWithAnimation } = useDialogTransition()
// 禁止打开弹窗时自动聚焦到搜索框（属于负优化）：焦点落在 <input> 里会吞掉 W / S / E 等
// 高频单键导航与确认快捷键，这里必须让默认焦点留在弹窗容器 shell 上，仅在用户主动点搜索框时聚焦。
const { titleId: uuid, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => cancel())
const searchInputRef = useTemplateRef<HTMLInputElement>('searchInputRef')
useSearchFocusTarget({
  getInput: () => searchInputRef.value,
  scope: uuid,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})

const rawTreeNodes = ref<IPioneerPlaylistTreeNode[]>([])
const loading = ref(false)
const dialogWriting = ref(false)
const loadError = ref('')
const playlistSearch = ref('')
const expandedFolderIds = ref<Set<number>>(new Set())
const selectedArea = ref<'recent' | 'tree' | ''>('')
const navIndex = ref(-1)
const flashArea = ref('')
const recentRowRefs = new Map<string, HTMLElement>()
let treeLoadVersion = 0
let flashTimer: number | null = null

const recentSelectedPlaylistIds = ref<string[]>(
  loadRecentDialogSelectedSongListUUIDs(
    RECENT_LIBRARY_KEY,
    runtime.setting.recentDialogSelectedSongListMaxCount ?? 10
  )
)
if (recentSelectedPlaylistIds.value.length > 0) {
  runtime.dialogSelectedSongListUUID = recentSelectedPlaylistIds.value[0]
  selectedArea.value = 'recent'
}

const resolveTemplateElement = (
  value: Element | ComponentPublicInstance | null
): HTMLElement | null => {
  if (value instanceof HTMLElement) return value
  if (!value || typeof value !== 'object' || !('$el' in value)) return null
  return value.$el instanceof HTMLElement ? value.$el : null
}

const setRecentRowRef = (id: string, el: Element | ComponentPublicInstance | null) => {
  const resolved = resolveTemplateElement(el)
  if (resolved) recentRowRefs.set(id, resolved)
  else recentRowRefs.delete(id)
}

const runWithDialogWriting = async <T,>(task: () => Promise<T>): Promise<T> => {
  shell.value?.focus({ preventScroll: true })
  dialogWriting.value = true
  try {
    return await task()
  } finally {
    dialogWriting.value = false
    await nextTick()
    if (typeof document !== 'undefined' && document.activeElement === document.body) {
      shell.value?.focus({ preventScroll: true })
    }
  }
}

const filteredTreeNodes = computed(() => filterTreeNodes(rawTreeNodes.value, playlistSearch.value))
const visibleTreeNodes = computed(() => filteredTreeNodes.value)
const allPlaylistNodes = computed(() => flattenPlayableNodes(rawTreeNodes.value))
const renderedExpandedFolderIds = computed(() => {
  const next = !playlistSearch.value.trim()
    ? new Set(expandedFolderIds.value)
    : new Set(collectFolderIds(filteredTreeNodes.value))
  return next
})

const searchKeyword = computed(() => normalizeKeyword(playlistSearch.value))

const recentPlaylistArr = computed<PseudoSongList[]>(() => {
  const result: PseudoSongList[] = []
  for (const item of recentSelectedPlaylistIds.value) {
    const node = findNodeById(rawTreeNodes.value, Number(item) || 0)
    if (isWritablePlaylistNode(node)) {
      result.push(toPseudoSongList(node))
    }
  }
  return result
})

const allSongListArr = computed<PseudoSongList[]>(() =>
  allPlaylistNodes.value.map(toPseudoSongList)
)

const visibleNavSongListArr = computed<PseudoSongList[]>(() =>
  flattenPlayableNodes(visibleTreeNodes.value, renderedExpandedFolderIds.value).map(
    toPseudoSongList
  )
)

const visibleCombinedNavList = computed<DialogNavItem[]>(() =>
  buildVisibleCombinedNavList(
    recentPlaylistArr.value,
    visibleNavSongListArr.value,
    String(playlistSearch.value || '')
  )
)

const syncNavIndexByUUID = () => {
  const list = visibleCombinedNavList.value || []
  navIndex.value = resolveDialogNavIndexByUUID(
    list,
    runtime.dialogSelectedSongListUUID,
    selectedArea.value
  )
}

const moveSelection = (direction: 1 | -1) => {
  const list = visibleCombinedNavList.value || []
  if (list.length === 0) return
  navIndex.value = resolveDialogNavMove(navIndex.value, direction, list.length)
  const target = list[navIndex.value]
  selectedArea.value = target.area
  runtime.dialogSelectedSongListUUID = target.uuid
}

const handleMoveDown = (e?: PreventableEvent | null) => {
  if (dialogWriting.value || closing.value) return
  try {
    e?.preventDefault?.()
  } catch {}
  moveSelection(1)
}

const handleMoveUp = (e?: PreventableEvent | null) => {
  if (dialogWriting.value || closing.value) return
  try {
    e?.preventDefault?.()
  } catch {}
  moveSelection(-1)
}

const exactMatchExists = computed(() => {
  const keyword = normalizeKeyword(playlistSearch.value)
  if (!keyword) return true
  return allSongListArr.value.some((item) => String(item.dirName || '').toLowerCase() === keyword)
})

const showCreateNow = computed(() => {
  const keyword = String(playlistSearch.value || '').trim()
  return Boolean(keyword) && !exactMatchExists.value
})

const filteredRecentPlaylistArr = computed(() => {
  if (!searchKeyword.value) return recentPlaylistArr.value
  return recentPlaylistArr.value.filter((item) =>
    String(item.dirName || '')
      .toLowerCase()
      .includes(searchKeyword.value)
  )
})

const filteredAllSongListIds = computed(() =>
  allSongListArr.value
    .filter((item) =>
      !searchKeyword.value
        ? true
        : String(item.dirName || '')
            .toLowerCase()
            .includes(searchKeyword.value)
    )
    .map((item) => item.uuid)
)

const selectedWritableNode = computed(() => {
  const selectedId = String(runtime.dialogSelectedSongListUUID || '').trim()
  if (!selectedId) return null
  const selectionVisible = !searchKeyword.value || filteredAllSongListIds.value.includes(selectedId)
  if (!selectionVisible) return null
  const node = findNodeById(rawTreeNodes.value, Number(selectedId) || 0)
  return isWritablePlaylistNode(node) ? node : null
})

const canConfirmSelection = computed(
  () => !dialogWriting.value && !loading.value && !loadError.value && !!selectedWritableNode.value
)

const confirmDisabledHint = computed(() => {
  if (dialogWriting.value) return t('rekordboxDesktop.writingInProgress')
  if (loading.value) return t('rekordboxDesktop.loadingPlaylistTree')
  if (loadError.value) return loadError.value
  if (!selectedWritableNode.value) return t('library.selectPlaylist')
  return ''
})

const clearFlashTimer = () => {
  if (flashTimer !== null) {
    window.clearInterval(flashTimer)
    flashTimer = null
  }
}

const flashBorder = (name: string) => {
  clearFlashTimer()
  flashArea.value = name
  let count = 0
  flashTimer = window.setInterval(() => {
    count += 1
    if (count >= 3) {
      clearFlashTimer()
      flashArea.value = ''
    }
  }, 500)
}

const syncRuntimeDesktopTree = (result: LoadTreeResult) => {
  const sourceKey = String(
    result.sourceKey || runtime.pioneerDeviceLibrary.selectedSourceKey || ''
  ).trim()
  const rootPath = String(
    result.sourceRootPath || runtime.pioneerDeviceLibrary.selectedSourceRootPath || ''
  ).trim()
  if (!sourceKey || !rootPath) return

  const sourceCacheKey = buildRekordboxSourceCacheKey({
    sourceKind: 'desktop',
    sourceKey,
    rootPath,
    libraryType: 'masterDb'
  })
  const browserTree = Array.isArray(result.treeNodes) ? result.treeNodes : []
  setCachedRekordboxSourceTree(sourceCacheKey, browserTree)
  if (runtime.pioneerDeviceLibrary.selectedSourceKind !== 'desktop') return
  runtime.pioneerDeviceLibrary.treeNodes = browserTree
}

const loadTree = async (preferredPlaylistId = Number(runtime.dialogSelectedSongListUUID) || 0) => {
  const version = ++treeLoadVersion
  loading.value = true
  loadError.value = ''
  try {
    const result = (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'load-tree')
    )) as LoadTreeResult
    if (version !== treeLoadVersion) return
    rawTreeNodes.value = Array.isArray(result?.treeNodes)
      ? result.treeNodes.filter((node) => !node.isAllTracks)
      : []

    const validRecentIds = recentSelectedPlaylistIds.value.filter((item) =>
      isWritablePlaylistNode(findNodeById(rawTreeNodes.value, Number(item) || 0))
    )
    if (validRecentIds.length !== recentSelectedPlaylistIds.value.length) {
      recentSelectedPlaylistIds.value = validRecentIds
      persistRecentDialogSelectedSongListUUIDs(RECENT_LIBRARY_KEY, validRecentIds)
    }

    const nextSelectedId =
      preferredPlaylistId > 0 &&
      isWritablePlaylistNode(findNodeById(rawTreeNodes.value, preferredPlaylistId))
        ? preferredPlaylistId
        : Number(allSongListArr.value[0]?.uuid) || 0

    runtime.dialogSelectedSongListUUID = nextSelectedId > 0 ? String(nextSelectedId) : ''
    if (nextSelectedId > 0 && !selectedArea.value) {
      selectedArea.value = 'tree'
    }
    syncRuntimeDesktopTree(result)
  } catch (error) {
    if (version !== treeLoadVersion) return
    loadError.value =
      error instanceof Error ? error.message : String(error || t('common.unknownError'))
    rawTreeNodes.value = []
    runtime.dialogSelectedSongListUUID = ''
  } finally {
    if (version === treeLoadVersion) loading.value = false
  }
}

const { showFailureDialog, openCreatePlaylistDialog, contextmenuEvent, handleNodeContextmenu } =
  useRekordboxDesktopActions(
    dialogWriting,
    playlistSearch,
    selectedArea,
    expandedFolderIds,
    loadTree,
    runWithDialogWriting
  )

const {
  dragSourceId,
  dragTarget,
  handleDragStartNode,
  handleDragOverNode,
  handleDragEnterNode,
  handleDragLeaveNode,
  handleDragEndNode,
  handleDragOverRootEnd,
  handleDragEnterRootEnd,
  handleDragLeaveRootEnd,
  handleDropNode,
  handleDropRootEnd
} = useRekordboxTreeDrag(
  rawTreeNodes,
  dialogWriting,
  selectedArea,
  searchKeyword,
  showFailureDialog,
  loadTree,
  runWithDialogWriting
)

const createNow = async () => {
  if (dialogWriting.value || closing.value) return
  const playlistName = String(playlistSearch.value || '').trim()
  if (!playlistName) return
  await openCreatePlaylistDialog(0, playlistName)
}

const clearSearch = () => {
  if (dialogWriting.value || closing.value) return
  playlistSearch.value = ''
  searchInputRef.value?.focus()
}

const collapseButtonHandleClick = async () => {
  if (dialogWriting.value || closing.value) return
  expandedFolderIds.value = new Set()
  await nextTick()
}

const selectRecentPlaylist = (playlistId: string) => {
  if (dialogWriting.value || closing.value) return
  runtime.dialogSelectedSongListUUID = playlistId
  selectedArea.value = 'recent'
}

const confirmRecentPlaylist = () => {
  if (dialogWriting.value || closing.value) return
  confirmHandle()
}

const selectPlaylist = (node: IPioneerPlaylistTreeNode) => {
  if (dialogWriting.value || closing.value) return
  if (!isWritablePlaylistNode(node)) return
  runtime.dialogSelectedSongListUUID = String(node.id)
  selectedArea.value = 'tree'
}

const toggleFolder = (node: IPioneerPlaylistTreeNode) => {
  if (dialogWriting.value || closing.value) return
  if (!node.isFolder) return
  const next = new Set(expandedFolderIds.value)
  if (next.has(node.id)) next.delete(node.id)
  else next.add(node.id)
  expandedFolderIds.value = next
}

const confirmHandle = () => {
  if (dialogWriting.value || closing.value) return
  const selectedId = String(runtime.dialogSelectedSongListUUID || '').trim()
  const selectionVisible =
    !normalizeKeyword(playlistSearch.value) || filteredAllSongListIds.value.includes(selectedId)
  const selectedNode = findNodeById(rawTreeNodes.value, Number(selectedId) || 0)
  if (!selectedId || !selectionVisible || !isWritablePlaylistNode(selectedNode)) {
    if (!flashArea.value) {
      flashBorder('selectSongList')
    }
    return
  }

  const nextRecent = recentSelectedPlaylistIds.value.filter((item) => item !== selectedId)
  nextRecent.unshift(selectedId)
  const maxCount = runtime.setting.recentDialogSelectedSongListMaxCount ?? 10
  recentSelectedPlaylistIds.value = nextRecent.slice(0, maxCount)
  persistRecentDialogSelectedSongListUUIDs(RECENT_LIBRARY_KEY, recentSelectedPlaylistIds.value)

  closeWithAnimation(() => {
    props.confirmCallback({
      target: {
        mode: 'append',
        playlistId: Number(selectedId),
        playlistName: selectedNode?.name || ''
      }
    })
  })
}

const cancel = () => {
  if (dialogWriting.value || closing.value) return
  closeWithAnimation(() => {
    props.cancelCallback()
  })
}

const handleSearchEnter = async () => {
  if (dialogWriting.value || closing.value) return
  if (!normalizeKeyword(playlistSearch.value)) {
    confirmHandle()
    return
  }
  syncNavIndexByUUID()
  const list = visibleCombinedNavList.value
  const target = list[navIndex.value] ?? list[0]
  if (!target) {
    await openCreatePlaylistDialog(0, String(playlistSearch.value || '').trim())
    shell.value?.focus({ preventScroll: true })
    return
  }
  runtime.dialogSelectedSongListUUID = target.uuid
  selectedArea.value = target.area
  syncNavIndexByUUID()
  shell.value?.focus({ preventScroll: true })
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

watch(
  () => allSongListArr.value.length,
  (len) => {
    if (len > 0 && !runtime.dialogSelectedSongListUUID) {
      runtime.dialogSelectedSongListUUID = allSongListArr.value[0].uuid
      selectedArea.value = 'tree'
      syncNavIndexByUUID()
    }
  },
  { immediate: true }
)

watch(
  () => runtime.dialogSelectedSongListUUID,
  (val) => {
    if (!val) {
      selectedArea.value = ''
      navIndex.value = -1
      return
    }
    const inRecent = recentPlaylistArr.value.some((item) => item.uuid === val)
    const inTree = allSongListArr.value.some((item) => item.uuid === val)
    if (inRecent && inTree) {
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

watch(
  [
    () => runtime.dialogSelectedSongListUUID,
    () => selectedArea.value,
    () => recentPlaylistArr.value.length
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

const clearSearchIfNonEmpty = () => {
  if (!playlistSearch.value) return false
  clearSearch()
  return true
}

onMounted(() => {
  hotkeys('s', uuid, () => {
    handleMoveDown()
  })
  hotkeys('w', uuid, () => {
    handleMoveUp()
  })
  hotkeys('down', uuid, (e) => {
    handleMoveDown(e)
  })
  hotkeys('up', uuid, (e) => {
    handleMoveUp(e)
  })
  hotkeys('E,Enter', uuid, (event) => {
    if (!closing.value && !event.repeat && !event.isComposing && event.keyCode !== 229)
      confirmHandle()
    return false
  })
  // 不要在这里自动 focus searchInputRef：打开选择目标歌单弹窗时自动聚焦搜索框是负优化，
  // 会导致 W / S / E 等快捷键被输入框拦截失效；用户需要搜索时再手动点击搜索框。
  void loadTree()
})

onUnmounted(() => {
  treeLoadVersion++
  clearFlashTimer()
  hotkeys.unbind('s', uuid)
  hotkeys.unbind('w', uuid)
  hotkeys.unbind('down', uuid)
  hotkeys.unbind('up', uuid)
  hotkeys.unbind('E,Enter', uuid)
  runtime.dialogSelectedSongListUUID = ''
  runtime.selectSongListDialogShow = false
})
</script>

<template>
  <div
    class="dialog unselectable rekordboxDesktopTargetDialog"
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
      :inert="closing"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @contextmenu.stop.prevent="contextmenuEvent($event, 0, defaultPlaylistName)"
    >
      <div :id="uuid" class="unselectable libraryTitle dialog-title dialog-header">
        <div class="collapseButtonPlaceholder"></div>
        <span>{{ props.dialogTitle }}</span>
        <div class="collapseButtonWrapper">
          <PlaylistCollapseButton :disabled="dialogWriting" @collapse="collapseButtonHandleClick" />
        </div>
      </div>

      <div class="dialog-body">
        <div class="librarySearchWrapper">
          <div class="searchRow">
            <div class="searchInputWrapper">
              <input
                ref="searchInputRef"
                v-model="playlistSearch"
                class="searchInput"
                :placeholder="t('playlist.searchPlaylists')"
                :disabled="dialogWriting"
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
              <PlaylistSearchClearButton
                v-if="playlistSearch"
                :disabled="dialogWriting"
                @clear="clearSearch"
              />
            </div>
            <button
              type="button"
              @keydown.enter.stop
              v-if="showCreateNow"
              class="createNowBtn"
              :disabled="dialogWriting"
              :class="{ disabledAction: dialogWriting }"
              @click="createNow()"
            >
              {{ t('playlist.createNow') }}
            </button>
          </div>
        </div>

        <div
          v-if="
            allSongListArr.length > 0 ||
            visibleTreeNodes.length > 0 ||
            loading ||
            Boolean(loadError)
          "
          class="unselectable libraryArea flashing-border"
          :class="{ 'is-flashing': flashArea === 'selectSongList' }"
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
                v-if="filteredRecentPlaylistArr.length > 0"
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
                    v-for="item of filteredRecentPlaylistArr"
                    :key="item.uuid"
                    :ref="(el) => setRecentRowRef(item.uuid, el)"
                    class="recentLibraryItem"
                    :class="{
                      selectedDir:
                        selectedArea === 'recent' &&
                        item.uuid === runtime.dialogSelectedSongListUUID
                    }"
                    @click="selectRecentPlaylist(item.uuid)"
                    @dblclick="confirmRecentPlaylist()"
                  >
                    <div
                      style="
                        width: 20px;
                        justify-content: center;
                        align-items: center;
                        display: flex;
                      "
                    >
                      <img class="songlist-icon" :src="listIconAsset" />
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
                    </div>
                  </div>
                  <div class="libraryDropSpace"></div>
                </div>
              </div>

              <div class="sectionCard sectionCard--all">
                <div class="sectionHeader">
                  <div class="sectionTitle">
                    <span class="sectionAccent sectionAccent--all"></span>
                    <span>{{ t('library.allPlaylists') }}</span>
                  </div>
                </div>
                <div
                  class="sectionBody sectionBody--allDrop"
                  @dragover.prevent="handleDragOverRootEnd"
                  @dragenter.prevent="handleDragEnterRootEnd"
                  @dragleave="handleDragLeaveRootEnd"
                  @drop.prevent="handleDropRootEnd"
                >
                  <template v-for="item of visibleTreeNodes" :key="`${item.id}`">
                    <RekordboxDesktopTargetTreeItem
                      :node="item"
                      :depth="0"
                      :expanded-ids="renderedExpandedFolderIds"
                      :selected-playlist-id="Number(runtime.dialogSelectedSongListUUID) || 0"
                      :interaction-disabled="dialogWriting"
                      keyboard-selection
                      :drag-target-node-id="dragTarget?.nodeId || null"
                      :drag-target-approach="dragTarget?.approach || ''"
                      :drag-source-id="dragSourceId"
                      @toggle-folder="toggleFolder"
                      @select-playlist="selectPlaylist"
                      @dbl-click-song-list="confirmHandle()"
                      @contextmenu-node="handleNodeContextmenu"
                      @dragstart-node="handleDragStartNode"
                      @dragover-node="handleDragOverNode"
                      @dragenter-node="handleDragEnterNode"
                      @dragleave-node="handleDragLeaveNode"
                      @drop-node="handleDropNode"
                      @dragend-node="handleDragEndNode"
                    />
                  </template>
                  <div
                    v-if="loading || loadError || (!loading && !visibleTreeNodes.length)"
                    class="libraryEmptyHint"
                  >
                    <span v-if="loading">{{ t('rekordboxDesktop.loadingPlaylistTree') }}</span>
                    <template v-else-if="loadError">
                      <span class="selectable" role="alert">{{ loadError }}</span>
                      <button
                        type="button"
                        class="button button--compact"
                        style="margin-top: 8px"
                        :disabled="dialogWriting"
                        @keydown.enter.stop
                        @click="void loadTree()"
                      >
                        {{ t('common.retry') }}
                      </button>
                    </template>
                    <span v-else>{{ t('rekordboxDesktop.emptyPlaylistTree') }}</span>
                  </div>
                  <div
                    v-if="!loading && visibleTreeNodes.length > 0"
                    class="libraryDropSpace"
                    :class="{ 'libraryDropSpace--active': dragTarget?.placement === 'root-end' }"
                  ></div>
                </div>
              </div>
            </div>
          </OverlayScrollbarsComponent>
        </div>

        <div
          v-else
          class="unselectable flashing-border"
          :class="{ 'is-flashing': flashArea === 'selectSongList' }"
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

      <DialogActionFooter
        :action-label="t('rekordboxDesktop.confirmAction')"
        :action-disabled="!canConfirmSelection"
        :action-disabled-hint="confirmDisabledHint"
        :cancel-disabled="dialogWriting"
        @confirm="confirmHandle"
        @cancel="cancel"
      />

      <div v-if="dialogWriting" class="dialogBusyMask" data-dialog-drag-ignore="true">
        <div class="dialogBusyCard">
          <span class="dialogBusySpinner"></span>
          <span>{{ t('rekordboxDesktop.writingInProgress') }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
