<script setup lang="ts">
import { libraryNodeNameError } from '@shared/libraryNodeName'
import PlaylistSearchClearButton from '@renderer/components/PlaylistSearchClearButton.vue'
import PlaylistCollapseButton from '@renderer/components/PlaylistCollapseButton.vue'
import { computed, onMounted, onUnmounted, ref, useTemplateRef, type PropType } from 'vue'
import SavedFilterEntries from './librarySelectArea/SavedFilterEntries.vue'
import { isLocalSavedFilterLibrary } from '@renderer/stores/savedSongFilters'
import libraryItem from '@renderer/components/libraryItem/index.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { v4 as uuidV4 } from 'uuid'
import confirm from '@renderer/components/confirmDialog'
import rightClickMenu from '../../components/rightClickMenu'
import { t, toLibraryDisplayName } from '@renderer/utils/translate'
import emitter from '../../utils/mitt'
import { handleLibraryAreaEmptySpaceDrop } from '@renderer/utils/dragUtils'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { useLibraryTreeSortUi } from '@renderer/composables/useLibraryTreeSortUi'
import { canRevealLibraryRootInExplorer } from '@renderer/components/libraryItem/libraryContextMenuHelpers'
import { emptyRecycleBin } from '@renderer/utils/recycleBinActions'
import { isLibraryTreeManualSort, setLibraryTreeTrackCount } from '@renderer/utils/libraryTreeSort'
import { NETEASE_LIBRARY_NAME } from '@shared/netease'
import {
  handleNeteaseLibraryContextMenu,
  neteaseCatalogSyncing
} from '@renderer/utils/neteaseActions'
import {
  SEARCH_FOCUS_PRIORITY,
  SEARCH_FOCUS_WINDOW_SCOPE,
  useSearchFocusTarget
} from '@renderer/composables/useSearchFocus'
import type { IDir, IMenu } from 'src/types/globals'

const runtime = useRuntimeStore()
const props = defineProps({
  uuid: {
    type: String,
    required: true
  },
  virtualRoot: Object as PropType<IDir>,
  virtualEmptyHint: String,
  virtualSyncing: Boolean,
  virtualShowHint: Boolean
})
const emit = defineEmits<{ 'virtual-menu': [event: MouseEvent] }>()
const libraryData = computed(() => {
  if (props.virtualRoot) return props.virtualRoot
  const data = libraryUtils.getLibraryTreeByUUID(props.uuid)
  if (data === null) {
    throw new Error(`libraryData error: ${JSON.stringify(data)}`)
  }
  return data
})

const libraryName = computed(() => libraryData.value.dirName)
const isRecycleBin = computed(() => runtime.libraryAreaSelected === 'RecycleBin')
const isReadOnlyLocalTree = computed(
  () =>
    Boolean(props.virtualRoot) || isRecycleBin.value || libraryName.value === NETEASE_LIBRARY_NAME
)
const isNeteaseSyncing = computed(
  () => libraryName.value === NETEASE_LIBRARY_NAME && neteaseCatalogSyncing.value
)
const {
  isManualSort,
  showSortButton,
  sortButtonBubbleTitle,
  sortIconMaskStyle,
  displayedChildren,
  isAwaitingTrackCounts,
  openSortMenu
} = useLibraryTreeSortUi({
  libraryName,
  libraryRoot: libraryData,
  isActive: () => runtime.libraryAreaSelected === libraryName.value,
  forceManual: isRecycleBin,
  reverseChildren: isRecycleBin
})

const showHint = computed(() => {
  if (props.virtualRoot) {
    return Boolean(
      props.virtualSyncing || props.virtualShowHint || !libraryData.value.children?.length
    )
  }
  const children = libraryData.value.children
  const hasSpecialChild = children?.some((child) =>
    ['filterLibrarySonglistDemo1', 'curatedLibrarySonglistDemo1'].includes(child.uuid)
  )
  return !children?.length || (children?.length === 1 && hasSpecialChild)
})

/** 空库时的那行提示：各库建歌单的方式不同，不能一律说"右键新建" */
const emptyHintText = computed(() => {
  if (props.virtualRoot) return props.virtualEmptyHint || ''
  if (runtime.libraryAreaSelected === 'RecycleBin') return t('recycleBin.noDeletionRecords')
  // 网易云歌单只能从服务器同步下来，右键建不出来
  if (libraryData.value.dirName === NETEASE_LIBRARY_NAME) {
    if (neteaseCatalogSyncing.value) return t('netease.syncingLibraryHint')
    return t('netease.emptyLibraryHint')
  }
  return t('library.rightClickToCreate')
})

// 将核心库名称映射为 i18n key，仅用于显示
const libraryTitleText = computed(() => toLibraryDisplayName(libraryData.value.dirName))
const libraryTitleRef = useTemplateRef<HTMLElement>('libraryTitleRef')
const libraryTitleHovered = ref(false)
const libraryTitleTooltip = computed(
  () => libraryTitleRef.value?.textContent?.trim() || libraryTitleText.value
)

const emptyRecycleBinHandleClick = async () => {
  await emptyRecycleBin(runtime)
}

let welcomeCreatedPlaylistTimer: ReturnType<typeof setTimeout> | null = null
const markWelcomeCreatedPlaylist = (uuid: string) => {
  runtime.welcomeCreatedPlaylistUUID = uuid
  emitter.emit('welcome:playlist-created', { uuid })
  if (welcomeCreatedPlaylistTimer) clearTimeout(welcomeCreatedPlaylistTimer)
  welcomeCreatedPlaylistTimer = setTimeout(() => {
    if (runtime.welcomeCreatedPlaylistUUID === uuid) {
      runtime.welcomeCreatedPlaylistUUID = ''
    }
    welcomeCreatedPlaylistTimer = null
  }, 680)
}

const handleWelcomeCreatePlaylist = (kind: unknown) => {
  if (runtime.libraryAreaSelected !== libraryName.value) return
  if (runtime.layoutConfig.libraryAreaWidth <= 0) {
    runtime.layoutConfig.libraryAreaWidth = 200
  }

  if (
    kind === 'songList' &&
    (libraryName.value === 'FilterLibrary' || libraryName.value === 'CuratedLibrary')
  ) {
    const newUuid = uuidV4()
    libraryData.value.children = libraryData.value.children || []
    libraryData.value.children.unshift({
      uuid: newUuid,
      type: 'songList',
      dirName: ''
    })
    markWelcomeCreatedPlaylist(newUuid)
    return
  }

  if (kind === 'setList' && libraryName.value === 'SetLibrary') {
    const newUuid = uuidV4()
    libraryData.value.children = libraryData.value.children || []
    libraryData.value.children.unshift({
      uuid: newUuid,
      type: 'setList',
      dirName: ''
    })
    markWelcomeCreatedPlaylist(newUuid)
    return
  }

  if (libraryName.value === 'MixtapeLibrary' && kind === 'mixtape') {
    markWelcomeCreatedPlaylist(createPendingMixtapeList())
  }
}

onMounted(() => {
  emitter.on('welcome:create-playlist', handleWelcomeCreatePlaylist)
})

onUnmounted(() => {
  emitter.off('welcome:create-playlist', handleWelcomeCreatePlaylist)
  if (welcomeCreatedPlaylistTimer) clearTimeout(welcomeCreatedPlaylistTimer)
})

// 歌单筛选关键词（仅匹配歌单名）
const playlistSearch = ref('')
const playlistSearchInputRef = useTemplateRef<HTMLInputElement>('playlistSearchInputRef')
const clearPlaylistSearch = () => {
  playlistSearch.value = ''
  playlistSearchInputRef.value?.focus()
}
const handlePlaylistSearchEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  event.stopPropagation()
  if (playlistSearch.value) {
    playlistSearch.value = ''
  } else {
    playlistSearchInputRef.value?.blur()
  }
}

useSearchFocusTarget({
  getInput: () => playlistSearchInputRef.value,
  scope: SEARCH_FOCUS_WINDOW_SCOPE,
  priority: SEARCH_FOCUS_PRIORITY.sidebar
})
// 扁平化当前库下的全部歌单（不关心折叠状态）
const allSongListArr = computed<IDir[]>(() => {
  const result: IDir[] = []
  const traverse = (node?: IDir) => {
    if (!node) return
    if (node.type === 'songList' || node.type === 'mixtapeList' || node.type === 'setList') {
      result.push(node)
    }
    if (node.children && node.children.length) {
      for (const child of node.children) traverse(child as IDir)
    }
  }
  traverse(libraryData.value as unknown as IDir)
  return result
})
const hasSearchKeyword = computed(() => String(playlistSearch.value || '').trim().length > 0)
const hasSearchMatches = computed(() => {
  const keyword = String(playlistSearch.value || '')
    .trim()
    .toLowerCase()
  if (!keyword) return true
  return allSongListArr.value.some((item) =>
    String(item.dirName || '')
      .toLowerCase()
      .includes(keyword)
  )
})
const showNoSearchMatches = computed(
  () =>
    hasSearchKeyword.value &&
    !hasSearchMatches.value &&
    !isAwaitingTrackCounts.value &&
    !isNeteaseSyncing.value &&
    !props.virtualSyncing
)
const exactMatchExists = computed(() => {
  const keyword = String(playlistSearch.value || '')
    .trim()
    .toLowerCase()
  if (!keyword) return true
  return allSongListArr.value.some((x) => (x.dirName || '').toLowerCase() === keyword)
})
const directNameConflictExists = computed(() => {
  const keyword = String(playlistSearch.value || '')
    .trim()
    .toLowerCase()
  if (!keyword) return false
  const siblings = libraryData.value.children || []
  return siblings.some(
    (item) =>
      String(item?.dirName || '')
        .trim()
        .toLowerCase() === keyword
  )
})
const showCreateNow = computed(() => {
  if (isReadOnlyLocalTree.value) return false
  const keyword = String(playlistSearch.value || '').trim()
  if (!keyword) return false
  return !exactMatchExists.value && !directNameConflictExists.value
})
const isMixtapeLibrary = computed(() => runtime.libraryAreaSelected === 'MixtapeLibrary')
const isSetLibrary = computed(() => runtime.libraryAreaSelected === 'SetLibrary')
const createPendingMixtapeList = () => {
  const newUuid = uuidV4()
  for (let item of libraryData.value.children || []) {
    if (item.order) item.order++
  }
  libraryData.value.children = libraryData.value.children || []
  libraryData.value.children.unshift({
    uuid: newUuid,
    type: 'mixtapeList',
    dirName: '',
    order: 1,
    children: []
  } as IDir)
  return newUuid
}
const creatingPlaylist = ref(false)
const createNow = async () => {
  if (creatingPlaylist.value || isReadOnlyLocalTree.value) return
  const name = String(playlistSearch.value || '').trim()
  if (!name) return
  const nameError = libraryNodeNameError(name, runtime.setting.platform || runtime.platform)
  if (nameError) {
    await confirm({
      title: t('common.error'),
      content: [t(nameError)],
      confirmShow: false
    })
    return
  }
  if (directNameConflictExists.value) {
    await confirm({
      title: t('common.error'),
      content: [t('library.nameAlreadyExists', { name })],
      confirmShow: false
    })
    return
  }
  creatingPlaylist.value = true
  const newUuid = uuidV4()
  const nodeType = isMixtapeLibrary.value
    ? 'mixtapeList'
    : isSetLibrary.value
      ? 'setList'
      : 'songList'
  if (nodeType === 'songList' || nodeType === 'setList') {
    runtime.creatingSongListUUID = newUuid
  }
  try {
    for (const item of libraryData.value.children || []) {
      if (item.order) item.order++
    }
    libraryData.value.children = libraryData.value.children || []
    libraryData.value.children.unshift({
      uuid: newUuid,
      type: nodeType,
      dirName: name,
      order: 1,
      children: []
    } as IDir)
    const success = await libraryUtils.diffLibraryTreeExecuteFileOperation()
    if (success) {
      if (nodeType === 'songList') {
        setLibraryTreeTrackCount(newUuid, 0)
      }
      playlistSearch.value = ''
    }
  } finally {
    if (runtime.creatingSongListUUID === newUuid) {
      runtime.creatingSongListUUID = ''
    }
    creatingPlaylist.value = false
  }
}

const menuArr = ref<IMenu[][]>([
  [{ menuName: 'library.createPlaylist' }, { menuName: 'library.createFolder' }]
])
// 这些库的根目录在磁盘上是真实存在的文件夹，空白处右键可直接定位到资源管理器
const canRevealRootInExplorer = computed(() =>
  canRevealLibraryRootInExplorer(runtime.libraryAreaSelected)
)
const revealLibraryRootInExplorer = () => {
  const libraryPath = libraryUtils.findDirPathByUuid(libraryData.value.uuid)
  if (!libraryPath) return
  window.electron.ipcRenderer.send('openFileExplorer', libraryPath)
}
const contextmenuEvent = async (event: MouseEvent) => {
  if (props.virtualRoot) {
    emit('virtual-menu', event)
    return
  }
  if (libraryData.value.dirName === NETEASE_LIBRARY_NAME) {
    await handleNeteaseLibraryContextMenu(event)
    return
  }
  let baseMenuArr: IMenu[][]
  if (runtime.libraryAreaSelected === 'RecycleBin') {
    baseMenuArr = [[{ menuName: 'recycleBin.emptyRecycleBin' }]]
  } else if (runtime.libraryAreaSelected === 'MixtapeLibrary') {
    baseMenuArr = [[{ menuName: 'library.createMixtape' }, { menuName: 'library.createFolder' }]]
  } else if (runtime.libraryAreaSelected === 'SetLibrary') {
    baseMenuArr = [
      [
        { menuName: 'library.createSetPlaylist' },
        { menuName: 'library.pasteSet' },
        { menuName: 'library.createSetFolder' }
      ]
    ]
  } else {
    baseMenuArr = [[{ menuName: 'library.createPlaylist' }, { menuName: 'library.createFolder' }]]
  }
  if (canRevealRootInExplorer.value) {
    baseMenuArr.push([{ menuName: 'tracks.showInFileExplorer' }])
  }
  menuArr.value = baseMenuArr
  let result = await rightClickMenu({ menuArr: menuArr.value, clickEvent: event })
  if (result !== 'cancel') {
    if (result.menuName == 'tracks.showInFileExplorer') {
      revealLibraryRootInExplorer()
    } else if (result.menuName == 'library.createPlaylist') {
      const newUuid = uuidV4()
      libraryData.value.children = libraryData.value.children || []
      libraryData.value.children.unshift({
        uuid: newUuid,
        type: 'songList',
        dirName: ''
      })
      // 不在此时标记“创建中”，等待命名确认开始写盘时再标记
    } else if (result.menuName === 'library.pasteSet') {
      const { openPastedSet } = await import('@renderer/components/pastedSetDialog')
      openPastedSet(libraryData.value.uuid)
    } else if (result.menuName == 'library.createSetPlaylist') {
      const newUuid = uuidV4()
      libraryData.value.children = libraryData.value.children || []
      libraryData.value.children.unshift({
        uuid: newUuid,
        type: 'setList',
        dirName: ''
      })
    } else if (result.menuName == 'library.createSetFolder') {
      libraryData.value.children = libraryData.value.children || []
      libraryData.value.children.unshift({
        uuid: uuidV4(),
        type: 'dir',
        dirName: ''
      })
    } else if (result.menuName == 'library.createMixtape') {
      createPendingMixtapeList()
    } else if (result.menuName == 'library.createFolder') {
      libraryData.value.children = libraryData.value.children || []
      libraryData.value.children.unshift({
        uuid: uuidV4(),
        type: 'dir',
        dirName: ''
      })
    } else if (result.menuName == 'recycleBin.emptyRecycleBin') {
      await emptyRecycleBinHandleClick()
    }
  }
}

const collapseButtonHandleClick = async () => {
  emitter.emit('collapseButtonHandleClick', libraryData.value.dirName)
}

const sortButtonRef = useTemplateRef<HTMLButtonElement>('sortButtonRef')

const dragApproach = ref('')
const dragover = (e: DragEvent) => {
  if (isReadOnlyLocalTree.value) {
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'none'
    }
    dragApproach.value = ''
    return
  }
  if (!isLibraryTreeManualSort(libraryName.value)) {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    dragApproach.value = ''
    return
  }
  if (e.dataTransfer === null) {
    throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
  }
  if (runtime.dragItemData === null) {
    e.dataTransfer.dropEffect = 'none'
    runtime.dragItemData = null
    return
  }
  e.dataTransfer.dropEffect = 'move'
  dragApproach.value = 'top'
}
const dragenter = (e: DragEvent) => {
  if (isReadOnlyLocalTree.value) {
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'none'
    }
    dragApproach.value = ''
    return
  }
  if (!isLibraryTreeManualSort(libraryName.value)) {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    dragApproach.value = ''
    return
  }
  if (e.dataTransfer === null) {
    throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
  }
  if (runtime.dragItemData === null) {
    e.dataTransfer.dropEffect = 'none'
    runtime.dragItemData = null
    return
  }
  e.dataTransfer.dropEffect = 'move'
  dragApproach.value = 'top'
}
const dragleave = (e: DragEvent) => {
  if (isReadOnlyLocalTree.value) {
    dragApproach.value = ''
    return
  }
  if (
    e.currentTarget instanceof HTMLElement &&
    e.relatedTarget instanceof Node &&
    e.currentTarget.contains(e.relatedTarget)
  ) {
    return
  }
  if (runtime.dragItemData === null) {
    if (e.dataTransfer === null) {
      throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
    }
    e.dataTransfer.dropEffect = 'none'
    runtime.dragItemData = null
    return
  }
  dragApproach.value = ''
}
const drop = async (e: DragEvent) => {
  if (isReadOnlyLocalTree.value) {
    dragApproach.value = ''
    runtime.dragItemData = null
    return
  }
  if (!isLibraryTreeManualSort(libraryName.value)) {
    runtime.dragItemData = null
    return
  }
  if (runtime.dragItemData === null) {
    if (e.dataTransfer === null) {
      throw new Error(`e.dataTransfer error: ${JSON.stringify(e.dataTransfer)}`)
    }
    e.dataTransfer.dropEffect = 'none'
    runtime.dragItemData = null
    return
  }

  dragApproach.value = ''

  try {
    // 使用 dragUtils 中的函数处理拖放到空白区域
    await handleLibraryAreaEmptySpaceDrop(runtime.dragItemData, libraryData.value)

    // 如果处理成功或失败，都清除拖拽数据
  } catch (error) {
    console.error('Drop operation failed:', error)
  } finally {
    runtime.dragItemData = null
  }
}

const handleContentClick = () => {
  runtime.focusArea = 'library'
  runtime.selectedPlaylistIds = []
  // 清空歌曲列表选中状态
  runtime.songsArea.selectedSongFilePath.length = 0
}
</script>
<template>
  <div class="content" @contextmenu.stop="contextmenuEvent" @click="handleContentClick">
    <div class="unselectable libraryTitle">
      <span
        ref="libraryTitleRef"
        class="libraryTitleText"
        @mouseenter="libraryTitleHovered = true"
        @mouseleave="libraryTitleHovered = false"
        ><slot name="title">{{ libraryTitleText }}</slot></span
      >
      <bubbleBox
        v-if="libraryTitleHovered && libraryTitleTooltip"
        :dom="libraryTitleRef || undefined"
        :title="libraryTitleTooltip"
        only-when-overflow
      />
      <div class="libraryTitleActions">
        <button
          type="button"
          @keydown.enter.stop
          :aria-label="sortButtonBubbleTitle"
          aria-haspopup="menu"
          v-if="showSortButton"
          ref="sortButtonRef"
          class="titleActionButton"
          :class="{ isActive: !isManualSort }"
          @click.stop="openSortMenu"
        >
          <span class="sortIcon" :style="sortIconMaskStyle"></span>
        </button>
        <bubbleBox
          v-if="showSortButton"
          :dom="sortButtonRef || undefined"
          :title="sortButtonBubbleTitle"
        />
        <PlaylistCollapseButton @collapse="collapseButtonHandleClick" />
      </div>
    </div>
    <!-- 顶部筛选输入框 -->
    <div class="librarySearchWrapper">
      <div class="searchRow">
        <div class="searchInputWrapper">
          <input
            ref="playlistSearchInputRef"
            v-model="playlistSearch"
            class="searchInput"
            :placeholder="t('playlist.searchPlaylists')"
            @keydown.esc="handlePlaylistSearchEscape"
          />
          <PlaylistSearchClearButton v-if="playlistSearch" @clear="clearPlaylistSearch" />
        </div>
        <button
          type="button"
          v-if="showCreateNow"
          class="createNowBtn"
          :disabled="creatingPlaylist"
          @keydown.enter.stop
          @click.stop="createNow"
        >
          {{ t('playlist.createNow') }}
        </button>
      </div>
    </div>
    <div class="unselectable libraryArea">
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
        <div class="libraryTreeDropSurface" role="tree">
          <div v-if="isAwaitingTrackCounts" class="trackCountSortLoading" role="status">
            <span class="trackCountSortLoadingSpinner" aria-hidden="true"></span>
            <span>{{ t('common.loading') }}</span>
          </div>
          <template v-for="item of displayedChildren" v-else :key="item.uuid">
            <libraryItem
              v-if="!(runtime.selectSongListDialogShow && !item.dirName)"
              :uuid="item.uuid"
              :library-name="libraryData.dirName"
              :filter-text="playlistSearch"
            />
          </template>
          <div
            class="libraryDropSpace"
            :class="{ borderTop: dragApproach == 'top' }"
            @dragover.stop.prevent="!virtualRoot && dragover($event)"
            @dragenter.stop.prevent="!virtualRoot && dragenter($event)"
            @drop.stop="!virtualRoot && drop($event)"
            @dragleave.stop="!virtualRoot && dragleave($event)"
          >
            <span
              v-if="showNoSearchMatches && runtime.layoutConfig.libraryAreaWidth !== 0"
              class="libraryStatusText"
            >
              {{ t('pioneer.noMatchingPlaylists') }}
            </span>
            <span
              v-else-if="showHint && runtime.layoutConfig.libraryAreaWidth !== 0"
              class="libraryStatusText"
            >
              <span
                v-if="isNeteaseSyncing || virtualSyncing"
                class="trackCountSortLoadingSpinner"
                aria-hidden="true"
              ></span>
              {{ emptyHintText }}
            </span>
          </div>
        </div>
      </OverlayScrollbarsComponent>
    </div>
    <SavedFilterEntries
      v-if="isLocalSavedFilterLibrary(libraryName)"
      :source-library="libraryName"
    />
  </div>
</template>
<style lang="scss" scoped>
@use '../../styles/treeDropFeedback';

.libraryTreeDropSurface {
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

.trackCountSortLoading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 8px;
  color: var(--text-weak);
  font-size: 12px;
}

.trackCountSortLoadingSpinner {
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: trackCountSortLoadingSpin 0.75s linear infinite;
}

@keyframes trackCountSortLoadingSpin {
  to {
    transform: rotate(360deg);
  }
}

.libraryDropSpace {
  @include treeDropFeedback.tree-root-drop-space-feedback;
  flex: 1 1 auto;
  min-height: 30px;
  box-sizing: border-box;
  display: flex;
  justify-content: center;
  align-items: center;
}

.libraryStatusText {
  font-size: 12px;
  color: var(--text-weak);
  line-height: 1.4;
  text-align: center;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.libraryArea {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
}

.content {
  height: 100%;
  width: 100%;
  display: flex;
  flex-grow: 1;
  min-height: 0;
  background-color: var(--bg-chrome);
  overflow: hidden;
  flex-direction: column;

  .libraryTitle {
    height: 35px;
    line-height: 35px;
    padding: 0 10px 0 16px;
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.04em;
    color: var(--text-weak);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;

    .libraryTitleText {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .libraryTitleActions {
      flex-shrink: 0;
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 2px;
    }

    .titleActionButton {
      border: 0;
      padding: 0;
      background: transparent;
      color: var(--text-weak);
      width: 22px;
      height: 22px;
      display: flex;
      justify-content: center;
      align-items: center;
      border-radius: 4px;
      cursor: pointer;

      &:hover {
        color: var(--text-bright, var(--text));
        background-color: var(--hover);
      }

      &.isActive {
        color: var(--text-bright, var(--text));
      }

      .sortIcon {
        width: 16px;
        height: 16px;
        background-color: currentColor;
        mask-image: var(--sort-icon-mask);
        mask-repeat: no-repeat;
        mask-position: center;
        mask-size: contain;
        -webkit-mask-image: var(--sort-icon-mask);
        -webkit-mask-repeat: no-repeat;
        -webkit-mask-position: center;
        -webkit-mask-size: contain;
      }
    }
  }
}

.librarySearchWrapper {
  flex-shrink: 0;
  padding: 4px 8px 8px;
  background-color: var(--bg-chrome);
}

.searchInput {
  width: 100%;
  height: 24px;
  line-height: 22px;
  background-color: var(--vscode-input-bg, var(--bg-elev));
  border: 1px solid var(--vscode-input-border, var(--border));
  outline: none;
  color: var(--text);
  border-radius: 4px;
  padding: 0 8px;
  box-sizing: border-box;
  font-size: 12px;
  font-weight: normal;
  transition: border-color 0.12s ease;

  &:hover {
    border-color: var(--border-strong);
  }

  &:focus {
    border-color: var(--accent);
  }
}

// 当鼠标悬停在输入框容器（包括清空按钮）时，也应用输入框的 hover 效果
.searchInputWrapper:hover .searchInput:not(:focus) {
  border-color: var(--border-strong);
}

.searchRow {
  display: flex;
  gap: 6px;
  align-items: center;
  width: 100%;
}

.searchRow .searchInput {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
}

.searchInputWrapper {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
}

.searchInputWrapper .searchInput {
  width: 100%;
  padding-right: 24px; // 为清空按钮预留空间
}

.createNowBtn:focus-visible,
.titleActionButton:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.createNowBtn {
  height: 22px;
  line-height: 22px;
  padding: 0 8px;
  font-size: 12px;
  border-radius: 2px;
  border: 1px solid var(--border);
  box-sizing: border-box;
  background-color: var(--bg-elev);
  color: var(--text);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  flex-shrink: 0;

  &:hover:not(:disabled) {
    background-color: var(--hover);
    border-color: var(--accent);
  }

  &:disabled {
    opacity: 0.6;
    cursor: default;
  }
}

.bubbleBox {
  height: 22px;
  line-height: 22px;
  text-align: center;
  position: relative;
  border-radius: 3px;
  border: 1px solid var(--border);
  font-size: 12px;
  background-color: var(--bg-elev);
  padding: 0 10px;
  font-weight: normal;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s;
}

.fade-enter,
.fade-leave-to {
  opacity: 0;
}
</style>
