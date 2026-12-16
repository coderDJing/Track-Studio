<script setup lang="ts">
import {
  inject,
  nextTick,
  ref,
  computed,
  watch,
  shallowRef,
  onUnmounted,
  useTemplateRef
} from 'vue'
import { virtualLibraryTreeKey } from './virtualLibraryTree'
import libraryItem from '@renderer/components/libraryItem/index.vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import listIconAsset from '@renderer/assets/listIcon.svg?asset'
import libraryUtils from '@renderer/utils/libraryUtils'
import confirm from '@renderer/components/confirmDialog'
import { handleNameInputKey } from '@renderer/utils/nameInputKey'
import { t } from '@renderer/utils/translate'
import emitter from '../../utils/mitt'
import { useDragSongs } from '@renderer/pages/modules/songsArea/composables/useDragSongs'
import { explainAcoustIdLookupBlock } from '@renderer/utils/acoustid'
import { useLibraryItemEditing } from './useLibraryItemEditing'
import { useLibraryContextMenu } from './useLibraryContextMenu'
import { useLibraryDragAndDrop } from './useLibraryDragAndDrop'
import { treeGhostDraggingUuid } from './treeGhostDrag'
import { useLibraryTrackCount } from './useLibraryTrackCount'
import { useLibraryFilter } from './useLibraryFilter'
import { resolveActivePlaybackSongListUUIDs } from '@renderer/utils/playbackSongListSources'
import {
  activateSongsAreaPane,
  replaceSongsAreaPaneSongList,
  resolveSongsAreaPaneForLibraryClick
} from '@renderer/utils/songsAreaSplit'
import { createTouchLongPressDrag } from '@renderer/utils/touchLongPressDrag'
import {
  getLibraryTreeSortRule,
  isLibraryTreeManualSort,
  libraryTreeSortRuleVersion,
  libraryTreeTrackCountVersion,
  sortLibraryTreeChildren
} from '@renderer/utils/libraryTreeSort'
import { showNearMouseTip } from '@renderer/utils/nearMouseTip'
import type { IDir } from '../../../../types/globals'
import { isNeteaseVirtualUuid } from '@shared/netease'
import { neteaseUnreadableHintKey } from '@renderer/utils/neteaseSyncCopy'
const listIcon = listIconAsset
const listIconMaskStyle = {
  '--icon-mask': `url("${listIcon}")`
}
const props = defineProps({
  uuid: {
    type: String,
    required: true
  },
  libraryName: {
    type: String,
    required: true
  },
  // 歌单筛选关键词（仅匹配歌单名）
  filterText: {
    type: [String, Object],
    default: ''
  }
})
const runtime = useRuntimeStore()
const touchPlaylistDrag = createTouchLongPressDrag()
const hasWarnedAcoustId = ref(false)
const warnAcoustIdMissing = () => {
  if (hasWarnedAcoustId.value) return
  void (async () => {
    const lookupBlock = await explainAcoustIdLookupBlock()
    if (!lookupBlock) return
    hasWarnedAcoustId.value = true
    void confirm({
      title: t('metadata.autoFillFingerprintHintTitle'),
      content: lookupBlock,
      confirmShow: false
    })
  })()
}
const { handleDropToSongList } = useDragSongs()

const dirDataRef = shallowRef<IDir | null>(null)
const fatherDirDataRef = shallowRef<IDir | null>(null)

const virtualTree = inject(virtualLibraryTreeKey, null)
const syncNodeRefs = () => {
  if (virtualTree) {
    dirDataRef.value = virtualTree.lookup(props.uuid)
    return
  }
  dirDataRef.value = libraryUtils.getLibraryTreeByUUID(props.uuid)
  fatherDirDataRef.value = libraryUtils.getFatherLibraryTreeByUUID(props.uuid)
}
syncNodeRefs()
if (virtualTree) watch(() => virtualTree.lookup(props.uuid), syncNodeRefs)

watch(
  () => props.uuid,
  () => {
    syncNodeRefs()
  }
)
watch(
  () => runtime.libraryTree,
  () => {
    syncNodeRefs()
  },
  // 不 deep：整树很深。网易云同步/删除后必须换掉 libraryTree 根引用，这里才会刷新。
  { deep: false }
)

const dirData = computed(() => dirDataRef.value)

const isSongList = computed(() => dirData.value?.type === 'songList')
const isMixtapeList = computed(() => dirData.value?.type === 'mixtapeList')
const isSetList = computed(() => dirData.value?.type === 'setList')
const isPlaylist = computed(() => isSongList.value || isMixtapeList.value || isSetList.value)

const rowEl = useTemplateRef<HTMLElement>('rowEl')

const {
  operationInputValue,
  inputHintText,
  inputHintShow,
  myInput,
  myInputHandleInput,
  inputKeyDownEnter,
  inputKeyDownEsc,
  inputBlurHandle,
  renameDivShow,
  renameDivValue,
  myRenameInput,
  renameInputHintShow,
  renameInputHintText,
  renameInputBlurHandle,
  renameInputKeyDownEnter,
  renameInputKeyDownEsc,
  renameMyInputHandleInput,
  startRename
} = useLibraryItemEditing({
  dirDataRef,
  fatherDirDataRef,
  runtime,
  props,
  emitter,
  onRenameCancelFocus: () => {
    void nextTick(() => {
      rowEl.value?.focus({ preventScroll: true })
    })
  }
})

// trackCount 直接读写共享的曲目数缓存，无需再单独同步一次
const { trackCount } = useLibraryTrackCount({ runtime, dirDataRef, props })

const displayedFolderChildren = computed(() => {
  const children = dirData.value?.children
  if (!children?.length) return children || []
  if (runtime.libraryAreaSelected === 'RecycleBin') return children
  void libraryTreeSortRuleVersion.value
  void libraryTreeTrackCountVersion.value
  return sortLibraryTreeChildren(children, getLibraryTreeSortRule(props.libraryName))
})

const dirChildShow = ref(false)
const dirChildRendered = ref(false)

const { rightClickMenuShow, contextmenuEvent, deleteDir } = useLibraryContextMenu({
  dirDataRef,
  fatherDirDataRef,
  runtime,
  props,
  emitter,
  dirChildRendered,
  dirChildShow,
  trackCount,
  warnAcoustIdMissing,
  startRename
})

const { dragApproach, dragstart, dragover, dragenter, dragleave, drop } = useLibraryDragAndDrop({
  runtime,
  dirDataRef,
  fatherDirDataRef,
  deleteDir,
  props,
  handleDropToSongList,
  emitter,
  isFolderCollapsed: () => dirDataRef.value?.type === 'dir' && !dirChildShow.value,
  expandFolder: () => {
    dirChildRendered.value = true
    dirChildShow.value = true
  }
})

const { shouldShow } = useLibraryFilter({
  props,
  dirDataRef,
  dirChildRendered,
  dirChildShow
})

const dirHandleClick = async (event: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>) => {
  const currentDirData = dirDataRef.value
  if (!currentDirData) return
  if (runtime.songDragSuppressClickUntilMs > Date.now()) return
  runtime.activeMenuUUID = ''
  runtime.focusArea = 'library'
  // 获取当前节点及其所有子项的 UUID
  const selfAndChildIds = libraryUtils.getAllUuids(currentDirData)
  const isFolder = !isPlaylist.value

  // 处理多选逻辑
  if (event.ctrlKey || event.metaKey) {
    // Ctrl+Click: 切换选中状态（文件夹包含子项），不打开歌单
    const isCurrentlySelected = runtime.selectedPlaylistIds.includes(props.uuid)
    if (isCurrentlySelected) {
      // 取消选中：移除自身及所有子项
      const childIdSet = new Set(selfAndChildIds)
      runtime.selectedPlaylistIds = runtime.selectedPlaylistIds.filter((id) => !childIdSet.has(id))
    } else {
      // 选中：添加自身及所有子项（去重）
      const merged = new Set([...runtime.selectedPlaylistIds, ...selfAndChildIds])
      runtime.selectedPlaylistIds = [...merged]
    }
    return
  } else if (event.shiftKey && runtime.selectedPlaylistIds.length > 0) {
    // Shift+Click: 范围选中（从最后一个选中的到当前），不打开歌单
    const currentLibrary =
      virtualTree?.root() ??
      (runtime.libraryTree.children || []).find(
        (lib) => lib.dirName === runtime.libraryAreaSelected
      )
    const allPlaylists = currentLibrary
      ? libraryUtils.collectSelectableLibraryUuids(currentLibrary, false)
      : []
    const lastSelectedId = runtime.selectedPlaylistIds[runtime.selectedPlaylistIds.length - 1]
    const lastIndex = allPlaylists.indexOf(lastSelectedId)
    const currentIndex = allPlaylists.indexOf(props.uuid)
    if (lastIndex !== -1 && currentIndex !== -1) {
      const start = Math.min(lastIndex, currentIndex)
      const end = Math.max(lastIndex, currentIndex)
      const rangeIds = allPlaylists.slice(start, end + 1)
      // 合并现有选中和范围选中
      const merged = new Set([...runtime.selectedPlaylistIds, ...rangeIds])
      runtime.selectedPlaylistIds = [...merged]
    }
    return
  } else if (isFolder) {
    // 普通单击文件夹: 只展开/折叠，不选中
    runtime.selectedPlaylistIds = []
  } else {
    // 普通单击歌单: 选中当前歌单
    runtime.selectedPlaylistIds = [props.uuid]
  }
  // 网易云分组/歌单是虚拟节点，没有磁盘目录。不能走本地库那套
  // dirPathExists + 失败就从树里删掉，否则一点「创建的歌单」就会误删。
  if (!virtualTree && !isNeteaseVirtualUuid(props.uuid)) {
    const songListPath = libraryUtils.findDirPathByUuid(props.uuid)
    const isSongListPathExist = await window.electron.ipcRenderer.invoke(
      'dirPathExists',
      songListPath
    )
    if (!isSongListPathExist) {
      await confirm({
        title: t('common.error'),
        content: [t('library.notExistOnDisk')],
        confirmShow: false
      })
      await deleteDir()
      return
    }
  }
  if (isPlaylist.value) {
    if (virtualTree) {
      virtualTree.open(props.uuid)
      return
    }
    if (runtime.songsAreaPanels.splitEnabled) {
      const pane = resolveSongsAreaPaneForLibraryClick(runtime)
      replaceSongsAreaPaneSongList(runtime, pane, props.uuid)
      activateSongsAreaPane(runtime, pane)
      return
    }
    if (runtime.songsArea.songListUUID === props.uuid) {
      runtime.songsArea.songListUUID = ''
      return
    }
    runtime.songsArea.selectedSongFilePath.length = 0
    runtime.songsArea.songListUUID = props.uuid
  } else {
    dirChildRendered.value = true
    dirChildShow.value = !dirChildShow.value
  }
}

const getVisibleTreeItems = (): HTMLElement[] => {
  const tree = rowEl.value?.closest('[role="tree"]')
  if (!tree) return []
  return Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter(
    (el) => el.offsetParent !== null
  )
}

const canKeyboardRename = computed(
  () =>
    !virtualTree &&
    runtime.libraryAreaSelected !== 'RecycleBin' &&
    props.libraryName !== 'QqMusicLibrary' &&
    props.libraryName !== 'NeteaseLibrary' &&
    Boolean(dirData.value?.dirName) &&
    !renameDivShow.value
)

const handleRowKeydown = (event: KeyboardEvent) => {
  if (event.target !== event.currentTarget) return
  if (event.isComposing || event.keyCode === 229) return
  const currentDirData = dirDataRef.value
  if (!currentDirData) return

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    void dirHandleClick(event)
    return
  }

  if (event.key === 'F2') {
    event.preventDefault()
    event.stopPropagation()
    if (!canKeyboardRename.value) return
    void startRename()
    return
  }

  if (event.key === 'ArrowRight') {
    event.preventDefault()
    event.stopPropagation()
    if (currentDirData.type !== 'dir') return
    if (!dirChildShow.value) {
      dirChildRendered.value = true
      dirChildShow.value = true
      return
    }
    if (!displayedFolderChildren.value.length) return
    const items = getVisibleTreeItems()
    const index = rowEl.value ? items.indexOf(rowEl.value) : -1
    const nextItem = index >= 0 ? items[index + 1] : undefined
    if (nextItem && rowEl.value?.nextElementSibling?.contains(nextItem)) {
      nextItem.focus()
    }
    return
  }

  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    event.stopPropagation()
    if (currentDirData.type === 'dir' && dirChildShow.value) {
      dirChildShow.value = false
      return
    }
    const parentRow = rowEl.value?.parentElement?.previousElementSibling
    if (
      typeof HTMLElement !== 'undefined' &&
      parentRow instanceof HTMLElement &&
      parentRow.getAttribute('role') === 'treeitem'
    ) {
      parentRow.focus()
    }
    return
  }

  if (
    event.key === 'ArrowDown' ||
    event.key === 'ArrowUp' ||
    event.key === 'Home' ||
    event.key === 'End'
  ) {
    event.preventDefault()
    event.stopPropagation()
    const items = getVisibleTreeItems()
    const index = rowEl.value ? items.indexOf(rowEl.value) : -1
    if (!items.length || index < 0) return
    let nextIndex = index
    if (event.key === 'ArrowDown') nextIndex = Math.min(items.length - 1, index + 1)
    else if (event.key === 'ArrowUp') nextIndex = Math.max(0, index - 1)
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = items.length - 1
    if (nextIndex !== index) {
      items[nextIndex]?.focus()
    }
  }
}

const handleCollapseButtonClick = (libraryName: unknown) => {
  if (String(libraryName || '') == props.libraryName) {
    dirChildShow.value = false
  }
}
emitter.on('collapseButtonHandleClick', handleCollapseButtonClick)

const indentWidth = ref(0)
const syncIndentWidth = () => {
  if (virtualTree) {
    indentWidth.value = virtualTree.depth(props.uuid) * 10
    return
  }
  const depth = libraryUtils.getDepthByUuid(props.uuid)
  indentWidth.value = typeof depth === 'number' ? (depth - 2) * 10 : 0
}
syncIndentWidth()
watch(
  () => props.uuid,
  () => {
    syncIndentWidth()
  }
)
watch(
  () => runtime.libraryTree,
  () => {
    syncIndentWidth()
  },
  { deep: false }
)

const activePlaybackSongListUUIDs = computed(() => {
  return resolveActivePlaybackSongListUUIDs(runtime)
})

const isPlaying = computed(() => {
  if (activePlaybackSongListUUIDs.value.length === 0) return false
  const libraryTree = virtualTree
    ? virtualTree.lookup(props.uuid)
    : libraryUtils.getLibraryTreeByUUID(props.uuid)
  if (libraryTree === null) return false
  const uuids = libraryUtils.getAllUuids(libraryTree)
  return activePlaybackSongListUUIDs.value.some((uuid) => uuids.includes(uuid))
})

const isOpenedInSongsArea = computed(() => {
  if (runtime.songsAreaPanels.splitEnabled) {
    return (['left', 'right'] as const).some(
      (pane) => runtime.songsAreaPanels.panes[pane].songListUUID === props.uuid
    )
  }
  return runtime.songsArea.songListUUID === props.uuid
})

const displayDirName = computed(() => {
  const d = dirData.value
  if (!d) return ''
  if (runtime.libraryAreaSelected === 'RecycleBin' && d.dirName) {
    // 支持分钟格式（无秒）与历史秒级格式
    const matchMinute = d.dirName.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})$/)
    if (matchMinute) {
      return `${matchMinute[1]}-${matchMinute[2]}-${matchMinute[3]} ${matchMinute[4]}:${matchMinute[5]}`
    }
    const matchSecond = d.dirName.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})$/)
    if (matchSecond) {
      return `${matchSecond[1]}-${matchSecond[2]}-${matchSecond[3]} ${matchSecond[4]}:${matchSecond[5]}:${matchSecond[6]}`
    }
  }
  if (
    (d.type === 'songList' || d.type === 'setList') &&
    runtime.setting.showPlaylistTrackCount &&
    trackCount.value !== null
  ) {
    return d.dirName
  }
  return d.dirName
})

// 供模板使用的名称（不带数量）
const nameForDisplay = computed(() => displayDirName.value)
const showTrackCount = computed(
  () =>
    (dirData.value?.type === 'songList' || dirData.value?.type === 'setList') &&
    runtime.setting.showPlaylistTrackCount &&
    trackCount.value !== null
)
// 网易云没拉到曲目，或整张专辑因版权无法在线播放：即使关了「显示曲目数」也要露出同一个警示徽标
const syncUnreadable = computed(
  () => dirData.value?.syncState === 'unreadable' || dirData.value?.syncState === 'copyright'
)
const neteaseUnreadableHint = computed(() =>
  t(neteaseUnreadableHintKey(dirData.value?.neteaseKind, dirData.value?.syncState))
)
const showCountBadge = computed(() => showTrackCount.value || syncUnreadable.value)
const countBadgeText = computed(() =>
  showTrackCount.value && trackCount.value !== null ? String(trackCount.value) : '!'
)
const nameTextRef = ref<HTMLElement | null>(null)
const nameTextHovered = ref(false)
const onlyShowBubbleWhenOverflow = computed(
  () => !Reflect.get(runtime.setting, 'songListBubbleAlways')
)
const openMixtapeHandleClick = () => {
  const currentDirData = dirDataRef.value
  if (!currentDirData || currentDirData.type !== 'mixtapeList') return
  const playlistPath = libraryUtils.findDirPathByUuid(props.uuid)
  window.electron.ipcRenderer.send('mixtape:open', {
    playlistId: props.uuid,
    playlistPath,
    playlistName: currentDirData.dirName
  })
}

const canStartLibraryItemDrag = computed(() => {
  void libraryTreeSortRuleVersion.value
  return (
    !virtualTree &&
    !!dirData.value?.dirName &&
    !renameDivShow.value &&
    runtime.libraryAreaSelected !== 'RecycleBin' &&
    isLibraryTreeManualSort(props.libraryName)
  )
})

const notifyAutoSortBlocksDrag = (clientX: number, clientY: number) => {
  if (isLibraryTreeManualSort(props.libraryName)) return
  if (runtime.libraryAreaSelected === 'RecycleBin') return
  showNearMouseTip(clientX, clientY, t('playlist.sortAutoBlocksDrag'))
}

const handleDragStartGuard = (event: DragEvent) => {
  if (!isLibraryTreeManualSort(props.libraryName)) {
    event.preventDefault()
    notifyAutoSortBlocksDrag(event.clientX, event.clientY)
    return
  }
  void dragstart(event)
}

const handleTouchStart = (event: TouchEvent) => {
  if (!canStartLibraryItemDrag.value) {
    const touch = event.touches[0]
    if (touch) notifyAutoSortBlocksDrag(touch.clientX, touch.clientY)
    return
  }
  const sourceElement = event.currentTarget
  if (!(sourceElement instanceof HTMLElement)) return
  touchPlaylistDrag.handleTouchStart(event, sourceElement)
}

onUnmounted(() => {
  emitter.off('collapseButtonHandleClick', handleCollapseButtonClick)
  touchPlaylistDrag.cancel()
})
</script>
<template>
  <div
    v-if="dirData"
    v-show="shouldShow"
    ref="rowEl"
    class="mainBody"
    role="treeitem"
    tabindex="0"
    :aria-expanded="dirData.type === 'dir' ? dirChildShow : undefined"
    :aria-selected="isOpenedInSongsArea || runtime.selectedPlaylistIds.includes(props.uuid)"
    style="display: flex; box-sizing: border-box"
    :style="{ paddingLeft: indentWidth + 'px', '--tree-drag-indent': indentWidth + 'px' }"
    :draggable="canStartLibraryItemDrag"
    :class="{
      rightClickBorder: rightClickMenuShow,
      borderTop: dragApproach == 'top',
      borderBottom: dragApproach == 'bottom',
      borderCenter: dragApproach == 'center',
      selectedDir: isOpenedInSongsArea && !runtime.selectedPlaylistIds.includes(props.uuid),
      selectedLibrary: runtime.selectedPlaylistIds.includes(props.uuid),
      welcomeCreatedPlaylist: runtime.welcomeCreatedPlaylistUUID === props.uuid,
      'is-ghost-slot': treeGhostDraggingUuid === props.uuid
    }"
    @contextmenu.stop.prevent="
      virtualTree ? virtualTree.menu($event, props.uuid) : contextmenuEvent($event)
    "
    @click.stop="dirHandleClick($event)"
    @keydown="handleRowKeydown"
    @touchstart="!virtualTree && handleTouchStart($event)"
    @dragover.stop.prevent="!virtualTree && dragover($event)"
    @dragstart.stop="handleDragStartGuard"
    @dragenter.stop.prevent="!virtualTree && dragenter($event)"
    @drop.stop.prevent="!virtualTree && drop($event)"
    @dragleave.stop="!virtualTree && dragleave($event)"
  >
    <div class="prefixIcon" :class="{ isPlaying: isPlaying }">
      <svg
        v-if="dirData.type == 'dir'"
        v-show="!dirChildShow"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        xmlns="http://www.w3.org/2000/svg"
        fill="currentColor"
      >
        <path
          fill-rule="evenodd"
          clip-rule="evenodd"
          d="M10.072 8.024L5.715 3.667l.618-.62L11 7.716v.618L6.333 13l-.618-.619 4.357-4.357z"
        />
      </svg>
      <svg
        v-if="dirData.type == 'dir'"
        v-show="dirChildShow"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        xmlns="http://www.w3.org/2000/svg"
        fill="currentColor"
      >
        <path
          fill-rule="evenodd"
          clip-rule="evenodd"
          d="M7.976 10.072l4.357-4.357.62.618L8.284 11h-.618L3 6.333l.619-.618 4.357 4.357z"
        />
      </svg>
      <span
        v-if="
          isPlaylist &&
          runtime.importingSongListUUID != props.uuid &&
          runtime.creatingSongListUUID !== props.uuid
        "
        class="library-list-icon"
        :class="{ 'is-playing': isPlaying }"
        :style="listIconMaskStyle"
      ></span>
      <div
        v-if="dirData.type == 'songList' && runtime.creatingSongListUUID === props.uuid"
        class="loading"
        :class="{ isPlayingLoading: isPlaying }"
      ></div>
      <div
        v-if="dirData.type == 'songList' && runtime.importingSongListUUID == props.uuid"
        class="loading"
        :class="{ isPlayingLoading: isPlaying }"
      ></div>
    </div>
    <div style="height: 23px; width: calc(100% - 20px)">
      <div
        v-if="dirData.dirName && !renameDivShow"
        class="nameRow"
        :class="{ isPlaying: isPlaying }"
      >
        <span
          ref="nameTextRef"
          :class="[
            'nameText',
            {
              'nameText--with-count': showCountBadge,
              'nameText--with-mixtape-action': dirData.type === 'mixtapeList'
            }
          ]"
          @mouseenter="nameTextHovered = true"
          @mouseleave="nameTextHovered = false"
          >{{ nameForDisplay }}</span
        >
        <bubbleBox
          v-if="nameTextHovered && nameForDisplay"
          :dom="nameTextRef || undefined"
          :title="nameForDisplay"
          :only-when-overflow="onlyShowBubbleWhenOverflow"
        />
        <span v-if="dirData.type === 'mixtapeList' || showCountBadge" class="rowActions">
          <bubbleBoxTrigger
            v-if="dirData.type === 'mixtapeList'"
            tag="button"
            type="button"
            class="recordButton"
            :class="{ isPlaying: isPlaying }"
            :title="t('mixtape.openRecordWindow')"
            draggable="false"
            @mousedown.stop
            @click.stop="openMixtapeHandleClick"
            @dragstart.stop.prevent
            @contextmenu.stop
          >
            {{ t('mixtape.recordButton') }}
          </bubbleBoxTrigger>
          <bubbleBoxTrigger
            v-if="showCountBadge"
            tag="span"
            class="countBadge"
            :class="{ isPlaying: isPlaying, 'is-unreadable': syncUnreadable }"
            :title="syncUnreadable ? neteaseUnreadableHint : t('tracks.title')"
          >
            {{ countBadgeText }}
          </bubbleBoxTrigger>
        </span>
      </div>
      <div v-if="!dirData.dirName">
        <input
          ref="myInput"
          v-model="operationInputValue"
          class="myInput"
          :data-welcome-created-playlist-input="
            runtime.welcomeCreatedPlaylistUUID === props.uuid ? props.uuid : undefined
          "
          :class="{ myInputRedBorder: inputHintShow }"
          @blur="inputBlurHandle"
          @keydown="handleNameInputKey($event, inputKeyDownEnter, inputKeyDownEsc)"
          @click.stop="() => {}"
          @contextmenu.stop="() => {}"
          @input="myInputHandleInput"
          @compositionend="myInputHandleInput"
        />
        <div v-show="inputHintShow" class="myInputHint">
          <div>{{ inputHintText }}</div>
        </div>
      </div>
      <div v-if="renameDivShow">
        <input
          ref="myRenameInput"
          v-model="renameDivValue"
          class="myInput"
          :class="{ myInputRedBorder: renameInputHintShow }"
          @blur="renameInputBlurHandle"
          @keydown="handleNameInputKey($event, renameInputKeyDownEnter, renameInputKeyDownEsc)"
          @click.stop="() => {}"
          @contextmenu.stop="() => {}"
          @input="renameMyInputHandleInput"
          @compositionend="renameMyInputHandleInput"
        />
        <div v-show="renameInputHintShow" class="myInputHint">
          <div>{{ renameInputHintText }}</div>
        </div>
      </div>
    </div>
  </div>
  <div
    v-if="dirData && dirData.type == 'dir' && dirChildRendered"
    v-show="dirChildShow"
    style="width: 100%; box-sizing: border-box"
  >
    <template v-for="item of displayedFolderChildren" :key="item.uuid">
      <libraryItem
        :uuid="item.uuid"
        :library-name="props.libraryName"
        :filter-text="props.filterText"
      />
    </template>
  </div>
</template>
<style lang="scss" scoped>
@use '../../pages/modules/songsArea/ghostDragCard';
@use '../../styles/treeDropFeedback';

.library-list-icon {
  width: 13px;
  height: 13px;
  display: inline-block;
  background-color: currentColor;
  color: var(--text);
  mask-image: var(--icon-mask);
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
  -webkit-mask-image: var(--icon-mask);
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-position: center;
  -webkit-mask-size: contain;
}

.mainBody.welcomeCreatedPlaylist {
  animation: welcomeCreatedPlaylistPulse 0.68s ease-out;
}

@keyframes welcomeCreatedPlaylistPulse {
  0% {
    background-color: color-mix(in srgb, var(--accent) 26%, transparent);
    box-shadow: inset 2px 0 0 var(--accent);
  }

  100% {
    background-color: transparent;
    box-shadow: inset 2px 0 0 transparent;
  }
}
.library-list-icon.is-playing {
  color: var(--accent);
}

.nameRow {
  line-height: 23px;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 8px; // 右侧留白，避免贴边
  position: relative; // 让徽标绝对定位不受省略号影响
}

.nameText {
  flex: 1 1 auto;
  min-width: 0;
  padding-right: 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nameText--with-count {
  padding-right: 42px;
}

.nameText--with-mixtape-action {
  padding-right: 62px;
}

.rowActions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
}

.recordButton {
  height: 18px;
  min-width: 36px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--border) 85%, transparent);
  border-radius: 9px;
  background-color: color-mix(in srgb, var(--bg-elev) 92%, transparent);
  color: var(--text-weak);
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.recordButton:hover {
  background-color: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}

.recordButton:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 60%, #ffffff);
  outline-offset: 1px;
}

.recordButton.isPlaying {
  border-color: color-mix(in srgb, var(--accent) 78%, transparent);
  color: var(--accent);
}

.countBadge {
  min-width: 18px;
  height: 16px;
  padding: 0 6px;
  border-radius: 8px;
  font-size: 11px;
  line-height: 16px;
  text-align: center;
  background-color: var(--hover);
  color: var(--text-weak);
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
}

.isPlaying.countBadge {
  background-color: var(--accent);
  color: #ffffff !important;
}

.countBadge.is-unreadable {
  background-color: color-mix(in srgb, var(--warning-text) 20%, transparent);
  color: var(--warning-text);
}
.isPlaying {
  color: var(--accent) !important;
}

.isPlayingLoading {
  border: 2px solid var(--accent) !important;
}

.loading {
  width: 8px;
  height: 8px;
  border: 2px solid var(--text);
  border-top-color: transparent;
  border-radius: 100%;
  animation: circle infinite 0.75s linear;
}

// 转转转动画
@keyframes circle {
  0% {
    transform: rotate(0);
  }

  100% {
    transform: rotate(360deg);
  }
}

.selectedDir {
  background-color: var(--hover);

  &:hover {
    background-color: var(--hover) !important;
  }
}

.selectedLibrary {
  background-color: color-mix(in srgb, var(--accent) 26%, var(--bg-chrome));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
  color: var(--text-bright, var(--text));

  &:hover {
    background-color: color-mix(in srgb, var(--accent) 30%, var(--bg-chrome)) !important;
  }
}

.mainBody {
  @include treeDropFeedback.tree-row-drag-feedback;

  &:hover {
    background-color: var(--hover);
  }

  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
}

.rightClickBorder {
  box-shadow: inset 0 0 0 1px var(--accent);
}

.myInput {
  width: calc(100% - 6px);
  height: 19px;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  outline: none;
  color: var(--text);
}

.myInputRedBorder {
  border: 1px solid var(--danger-text);
}

.myInputHint {
  div {
    width: calc(100% - 7px);
    min-height: 25px;
    line-height: 25px;
    background-color: color-mix(in srgb, var(--danger-text) 16%, var(--bg-elev));
    border-right: 1px solid var(--danger-text);
    border-left: 1px solid var(--danger-text);
    border-bottom: 1px solid var(--danger-text);
    color: var(--danger-text);
    font-size: 12px;
    padding-left: 5px;
    position: relative;
    z-index: 2;
  }
}

.prefixIcon {
  color: var(--text);
  width: 20px;
  min-width: 20px;
  height: 23px;
  display: flex;
  justify-content: center;
  align-items: center;
}
</style>
