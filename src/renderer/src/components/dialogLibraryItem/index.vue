<script lang="ts">
let latestDialogItemClickSeq = 0
</script>

<script setup lang="ts">
import {
  ref,
  nextTick,
  useTemplateRef,
  reactive,
  onMounted,
  onUnmounted,
  watch,
  computed
} from 'vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import dialogLibraryItem from '@renderer/components/dialogLibraryItem/index.vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import listIconAsset from '@renderer/assets/listIcon.svg?asset'
import libraryUtils from '@renderer/utils/libraryUtils'
import { v4 as uuidV4 } from 'uuid'
import confirm from '@renderer/components/confirmDialog'
import { handleNameInputKey } from '@renderer/utils/nameInputKey'
import { libraryNodeNameError } from '@shared/libraryNodeName'
import { t } from '@renderer/utils/translate'
import emitter from '../../utils/mitt'
import { isNeteaseVirtualUuid } from '@shared/netease'
import {
  handleDragStart,
  handleDragOver,
  handleDragEnter,
  handleDragLeave,
  handleDrop,
  type DragState
} from '../../utils/dragUtils'
import {
  getLibraryTreeSortRule,
  isLibraryTreeManualSort,
  libraryTreeSortRuleVersion,
  libraryTreeTrackCountVersion,
  sortLibraryTreeChildren
} from '@renderer/utils/libraryTreeSort'
import { showNearMouseTip } from '@renderer/utils/nearMouseTip'
import { buildPlaylistDeleteConfirmOptions } from '@renderer/components/libraryItem/libraryContextMenuHelpers'
import { clearSongsAreaPaneBySongListUUID } from '@renderer/utils/songsAreaSplit'
import {
  clearTreeGhostDrag,
  hideTreeDragImage,
  resolveTreeGhostKind,
  startTreeGhostDrag,
  treeGhostDraggingUuid
} from '../libraryItem/treeGhostDrag'
import type { IDir, IMenu } from '../../../../types/globals'
const listIcon = listIconAsset
type PlaylistContentChangedPayload = {
  uuids?: string[]
}
const props = defineProps({
  uuid: {
    type: String,
    required: true
  },
  libraryName: {
    type: String
  },
  needPaddingLeft: {
    type: Boolean,
    default: true
  },
  // 当父组件需要控制“避免与最近使用区重复高亮”时，传入 true
  suppressHighlight: {
    type: Boolean,
    default: false
  },
  // 歌单筛选关键词（仅匹配歌单名）
  filterText: {
    type: [String, Object],
    default: ''
  }
})
const runtime = useRuntimeStore()
let dirData = libraryUtils.getLibraryTreeByUUID(props.uuid)
if (dirData === null) {
  throw new Error(`dirData error: ${JSON.stringify(dirData)}`)
}
let fatherDirData = libraryUtils.getFatherLibraryTreeByUUID(props.uuid)
const isMixtapeDialog = computed(() => String(props.libraryName || '').startsWith('MixtapeLibrary'))
const isSetDialog = computed(() => props.libraryName === 'SetLibrary')
const isDialogListType = (node?: IDir | null) => {
  if (isMixtapeDialog.value) return node?.type === 'mixtapeList'
  if (isSetDialog.value) return node?.type === 'setList'
  return node?.type === 'songList'
}
const nameTextRef = ref<HTMLElement | null>(null)
const nameTextHovered = ref(false)
const onlyShowBubbleWhenOverflow = computed(
  () => !Reflect.get(runtime.setting, 'songListBubbleAlways')
)
const createPlaylistMenuKey = 'library.createPlaylist'
const createMixtapeMenuKey = 'library.createMixtape'
const createSetPlaylistMenuKey = 'library.createSetPlaylist'
const createSetFolderMenuKey = 'library.createSetFolder'
const createFolderMenuKey = 'library.createFolder'
const renameMenuKey = 'common.rename'
const deleteMenuKey = 'common.delete'
const deletePlaylistMenuKey = 'playlist.deletePlaylist'

const getPlatform = () => runtime.setting.platform || runtime.platform
const isCaseInsensitivePlatform = () => {
  const p = String(getPlatform() || '').toLowerCase()
  return p === 'win32' || p === 'darwin'
}

const validateNodeName = (
  rawName: string,
  options?: { ignoreUuid?: string }
): { valid: boolean; normalizedName: string; hintText: string } => {
  const trimmed = rawName.trim()
  const nameError = libraryNodeNameError(trimmed, getPlatform())
  if (nameError) {
    return { valid: false, normalizedName: trimmed, hintText: t(nameError) }
  }
  const caseInsensitive = isCaseInsensitivePlatform()
  const targetCompare = caseInsensitive ? trimmed.toLocaleLowerCase() : trimmed
  const exists = fatherDirData?.children?.some((obj) => {
    if (options?.ignoreUuid && obj.uuid === options.ignoreUuid) return false
    const siblingName = String(obj.dirName || '').trim()
    if (!siblingName) return false
    return (caseInsensitive ? siblingName.toLocaleLowerCase() : siblingName) === targetCompare
  })
  if (exists) {
    return {
      valid: false,
      normalizedName: trimmed,
      hintText: t('library.nameAlreadyExists', { name: trimmed })
    }
  }
  return { valid: true, normalizedName: trimmed, hintText: '' }
}

const syncCreateValidation = () => {
  const result = validateNodeName(operationInputValue.value)
  inputHintText.value = result.hintText
  inputHintShow.value = !result.valid
  return result
}

const myInputHandleInput = (event?: Event) => {
  if (event instanceof InputEvent && event.isComposing) return
  if (!fatherDirData) return
  syncCreateValidation()
}

const inputKeyDownEnter = () => {
  const result = syncCreateValidation()
  if (!result.valid) return
  myInput.value?.blur()
}

const resetDraftNode = () => {
  if (dirData && dirData.dirName == '') {
    const siblings = fatherDirData?.children
    const index = siblings?.findIndex((item) => item.uuid === props.uuid) ?? -1
    if (siblings && index >= 0) {
      siblings.splice(index, 1)
    }
  }
  if (runtime.dialogSelectedSongListUUID === props.uuid) {
    runtime.dialogSelectedSongListUUID = ''
  }
  operationInputValue.value = ''
  inputHintShow.value = false
}

const inputKeyDownEsc = () => {
  resetDraftNode()
}

const inputHintText = ref('')
let disposed = false
const inputBlurHandle = async () => {
  if (!fatherDirData) return
  if (fatherDirData.children === undefined) {
    throw new Error(`fatherDirData.children error: ${JSON.stringify(fatherDirData.children)}`)
  }
  const validation = syncCreateValidation()
  if (!validation.valid) {
    resetDraftNode()
    return
  }

  if (dirData) {
    for (let item of fatherDirData.children) {
      if (item.order) {
        item.order++
      }
    }
    if (isDialogListType(dirData)) runtime.creatingSongListUUID = dirData.uuid
    dirData.dirName = validation.normalizedName
    dirData.order = 1
    dirData.children = []
    operationInputValue.value = ''

    let success = false
    try {
      success = await libraryUtils.diffLibraryTreeExecuteFileOperation()
    } catch (error) {
      console.error('Failed to create playlist', error)
    } finally {
      if (runtime.creatingSongListUUID === dirData.uuid) runtime.creatingSongListUUID = ''
    }
    if (!success || disposed) {
      if (runtime.dialogSelectedSongListUUID === dirData.uuid) {
        runtime.dialogSelectedSongListUUID = ''
      }
      if (isSetDialog.value && !disposed) emits('setCreateFailed')
      return
    }

    // 命名完成并写盘成功后，再在对话框中高亮该歌单（不触发双击）
    if (isDialogListType(dirData)) {
      runtime.dialogSelectedSongListUUID = dirData.uuid
      emits('markTreeSelected')
      // 命名完成后刷新曲目数量显示（此时目录已存在）
      if (dirData.type === 'songList') {
        try {
          await ensureTrackCount()
        } catch {}
      }
    }
  }
}
let operationInputValue = ref('')

const inputHintShow = ref(false)

const myInput = useTemplateRef('myInput')
const rowEl = useTemplateRef('rowEl')
if (dirData && dirData.dirName == '') {
  nextTick(() => {
    myInput.value?.focus()
  })
}

const rightClickMenuShow = ref(false)
const buildCreateMenuItems = (): IMenu[] => {
  if (isMixtapeDialog.value) {
    return [{ menuName: createMixtapeMenuKey }, { menuName: createFolderMenuKey }]
  }
  if (isSetDialog.value) {
    return [{ menuName: createSetPlaylistMenuKey }, { menuName: createSetFolderMenuKey }]
  }
  return [{ menuName: createPlaylistMenuKey }, { menuName: createFolderMenuKey }]
}
const menuArr = ref<IMenu[][]>(
  dirData?.type == 'dir'
    ? [buildCreateMenuItems(), [{ menuName: renameMenuKey }, { menuName: deleteMenuKey }]]
    : [[{ menuName: renameMenuKey }, { menuName: deletePlaylistMenuKey }]]
)
const deleteDir = async () => {
  if (runtime.isProgressing) return
  if (dirData?.type === 'mixtapeList') {
    const allowed = await libraryUtils.ensureMixtapeDeleteAllowed(props.uuid)
    if (!allowed) return
  }
  const libraryTree = libraryUtils.getLibraryTreeByUUID(props.uuid)
  if (libraryTree === null) {
    throw new Error(`libraryTree error: ${JSON.stringify(libraryTree)}`)
  }
  if (!fatherDirData) return
  if (fatherDirData.children === undefined) {
    throw new Error(`fatherDirData.children error: ${JSON.stringify(fatherDirData.children)}`)
  }

  runtime.isProgressing = true
  try {
    const uuids = libraryUtils.getAllUuids(libraryTree)

    for (const deletedUuid of uuids) {
      clearSongsAreaPaneBySongListUUID(runtime, deletedUuid)
    }
    if (uuids.includes(runtime.songsArea.songListUUID)) {
      runtime.songsArea.songListUUID = ''
      runtime.songsArea.selectedSongFilePath.length = 0
      runtime.songsArea.songInfoArr = []
      runtime.songsArea.totalSongCount = 0
    }
    if (uuids.includes(runtime.playingData.playingSongListUUID)) {
      runtime.playingData.playingSongListUUID = ''
      runtime.playingData.playingSongListData = []
      runtime.playingData.playingSong = null
    }
    if (uuids.includes(runtime.dialogSelectedSongListUUID)) {
      runtime.dialogSelectedSongListUUID = ''
    }

    let deleteIndex: number | undefined
    for (const index in fatherDirData.children) {
      if (fatherDirData.children[index]?.uuid === dirData.uuid) {
        deleteIndex = Number(index)
        continue
      }
      if (fatherDirData.children[index].order && dirData.order) {
        if (fatherDirData.children[index].order > dirData.order) {
          fatherDirData.children[index].order--
        }
      }
    }
    if (deleteIndex === undefined) {
      return
    }
    fatherDirData.children.splice(deleteIndex, 1)
    await libraryUtils.diffLibraryTreeExecuteFileOperation()
  } finally {
    runtime.isProgressing = false
  }
}
const contextmenuEvent = async (event: MouseEvent) => {
  if (!isNeteaseVirtualUuid(props.uuid)) {
    let songListPath = libraryUtils.findDirPathByUuid(props.uuid)
    let isSongListPathExist = await window.electron.ipcRenderer.invoke(
      'dirPathExists',
      songListPath
    )
    if (!isSongListPathExist) {
      await confirm({
        title: t('common.error'),
        content: [t('library.notExistOnDisk')],
        confirmShow: false
      })
      deleteDir()
      return
    }
  }
  rightClickMenuShow.value = true
  let result = await rightClickMenu({ menuArr: menuArr.value, clickEvent: event })
  rightClickMenuShow.value = false
  if (result !== 'cancel') {
    if (result.menuName == createPlaylistMenuKey || result.menuName == createSetPlaylistMenuKey) {
      dirChildRendered.value = true
      dirChildShow.value = true
      const newUuid = uuidV4()
      dirData.children = dirData.children || []
      dirData.children.unshift({
        uuid: newUuid,
        dirName: '',
        type: result.menuName == createSetPlaylistMenuKey ? 'setList' : 'songList'
      })
      runtime.dialogSelectedSongListUUID = ''
    } else if (result.menuName == createMixtapeMenuKey) {
      dirChildRendered.value = true
      dirChildShow.value = true
      const newUuid = uuidV4()
      dirData.children = dirData.children || []
      dirData.children.unshift({
        uuid: newUuid,
        dirName: '',
        type: 'mixtapeList'
      })
    } else if (
      result.menuName == createFolderMenuKey ||
      result.menuName == createSetFolderMenuKey
    ) {
      dirChildRendered.value = true
      dirChildShow.value = true
      dirData.children = dirData.children || []
      dirData.children.unshift({
        uuid: uuidV4(),
        dirName: '',
        type: 'dir'
      })
    } else if (result.menuName == renameMenuKey) {
      renameInputHintShow.value = false
      renameDivShow.value = true
      renameDivValue.value = dirData.dirName
      await nextTick()
      myRenameInput.value?.focus()
      myRenameInput.value?.select()
    } else if (result.menuName === deleteMenuKey || result.menuName === deletePlaylistMenuKey) {
      if (runtime.isProgressing) return
      if (dirData.type !== 'mixtapeList') {
        const answer = await confirm(
          buildPlaylistDeleteConfirmOptions([dirData], String(props.libraryName || ''))
        )
        if (answer !== 'confirm') return
      }
      await deleteDir()
    }
  }
}

const dirChildShow = ref(false)
const dirChildRendered = ref(false)
const selectList = () => {
  runtime.dialogSelectedSongListUUID = props.uuid
  emits('markTreeSelected')
}
const dirHandleClick = async () => {
  runtime.activeMenuUUID = ''
  const seq = ++latestDialogItemClickSeq
  if (
    isDialogListType(dirData) &&
    (!dirData.dirName || runtime.creatingSongListUUID === props.uuid)
  ) {
    return
  }
  if (isSetDialog.value && isDialogListType(dirData)) {
    selectList()
    return
  }
  if (!isNeteaseVirtualUuid(props.uuid)) {
    const songListPath = libraryUtils.findDirPathByUuid(props.uuid)
    let isSongListPathExist = false
    try {
      isSongListPathExist = Boolean(
        await window.electron.ipcRenderer.invoke('dirPathExists', songListPath)
      )
    } catch {
      return
    }
    if (disposed || seq !== latestDialogItemClickSeq) return
    if (!isSongListPathExist) {
      await confirm({
        title: t('common.error'),
        content: [t('library.notExistOnDisk')],
        confirmShow: false
      })
      if (!disposed) deleteDir()
      return
    }
  }
  if (isDialogListType(dirData)) {
    if (!dirData.dirName || runtime.creatingSongListUUID === props.uuid) return
    selectList()
  } else {
    dirChildRendered.value = true
    dirChildShow.value = !dirChildShow.value
  }
}
const emits = defineEmits(['dblClickSongList', 'markTreeSelected', 'setCreateFailed'])
const dirHandleDblClick = () => {
  if (isDialogListType(dirData)) {
    if (!dirData.dirName || runtime.creatingSongListUUID === props.uuid) return
    latestDialogItemClickSeq += 1
    selectList()
    emits('dblClickSongList')
  }
}

const handleCollapseButtonClick = (libraryName: unknown) => {
  if (String(libraryName || '') === `${props.libraryName}Dialog`) {
    dirChildShow.value = false
  }
}
emitter.on('collapseButtonHandleClick', handleCollapseButtonClick)
//----重命名功能--------------------------------------
const renameDivShow = ref(false)
const renameDivValue = ref('')
const myRenameInput = useTemplateRef('myRenameInput')
const renameInputHintShow = ref(false)
const renameInputHintText = ref('')
const collectSubtreeUuids = (node: IDir, out: Set<string>) => {
  if (node.uuid) out.add(node.uuid)
  for (const child of node.children || []) {
    collectSubtreeUuids(child, out)
  }
}

const syncRenameValidation = () => {
  const result = validateNodeName(renameDivValue.value, { ignoreUuid: props.uuid })
  renameInputHintText.value = result.hintText
  renameInputHintShow.value = !result.valid
  return result
}

let restoreFocusAfterRename = false

const finishRenameInput = (restoreFocus: boolean) => {
  renameDivValue.value = ''
  renameInputHintShow.value = false
  renameDivShow.value = false
  if (restoreFocus) {
    void nextTick(() => {
      rowEl.value?.focus({ preventScroll: true })
    })
  }
}

const renameInputBlurHandle = async () => {
  if (!renameDivShow.value) {
    restoreFocusAfterRename = false
    return
  }
  const shouldRestoreFocus = restoreFocusAfterRename
  restoreFocusAfterRename = false
  const validation = syncRenameValidation()
  if (!validation.valid || validation.normalizedName === dirData.dirName) {
    finishRenameInput(shouldRestoreFocus)
    return
  }

  const affectedUuids = new Set<string>()
  collectSubtreeUuids(dirData, affectedUuids)
  dirData.dirName = validation.normalizedName
  finishRenameInput(shouldRestoreFocus)

  let success = false
  try {
    success = await libraryUtils.diffLibraryTreeExecuteFileOperation()
  } catch (error) {
    console.error('Failed to rename playlist or folder', error)
  }
  if (!success) return
  if (affectedUuids.has(runtime.playingData.playingSongListUUID)) {
    runtime.playingData.playingSongListUUID = ''
    runtime.playingData.playingSongListData = []
    runtime.playingData.playingSong = null
  }
  const panesToReload: Array<{ pane: 'single' | 'left' | 'right'; uuid: string }> = []
  for (const pane of ['single', 'left', 'right'] as const) {
    const paneUuid = runtime.songsAreaPanels.panes[pane].songListUUID
    if (affectedUuids.has(paneUuid)) {
      panesToReload.push({ pane, uuid: paneUuid })
      runtime.songsAreaPanels.panes[pane].songListUUID = ''
    }
  }
  if (panesToReload.length > 0) {
    await nextTick()
    for (const { pane, uuid } of panesToReload) {
      if (!runtime.songsAreaPanels.panes[pane].songListUUID) {
        runtime.songsAreaPanels.panes[pane].songListUUID = uuid
      }
    }
  }
}
const renameInputKeyDownEnter = () => {
  const result = syncRenameValidation()
  if (!result.valid) return
  restoreFocusAfterRename = true
  myRenameInput.value?.blur()
}
const renameInputKeyDownEsc = () => {
  restoreFocusAfterRename = false
  finishRenameInput(true)
}
const renameMyInputHandleInput = (event?: Event) => {
  if (event instanceof InputEvent && event.isComposing) return
  if (!fatherDirData) return
  syncRenameValidation()
}

// 监听对话框重命名触发（无需先点击，直接对高亮项生效）
const handleDialogTriggerRename = async (targetUuid: unknown) => {
  try {
    if (targetUuid !== props.uuid) return
    if (!dirData?.dirName) return
    renameInputHintShow.value = false
    renameDivShow.value = true
    renameDivValue.value = dirData.dirName
    await nextTick()
    myRenameInput.value?.focus()
    myRenameInput.value?.select()
  } catch {}
}
emitter.on('dialog/trigger-rename', handleDialogTriggerRename)

const showCountBadge = computed(
  () =>
    dirData?.type === 'songList' &&
    runtime.setting.showPlaylistTrackCount &&
    trackCount.value !== null
)

const getVisibleTreeItems = (): HTMLElement[] => {
  const tree = rowEl.value?.closest('[role="tree"], .sectionBody')
  if (!tree) return []
  return Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter(
    (el) => el.offsetParent !== null
  )
}

const handleRowKeydown = (event: KeyboardEvent) => {
  if (event.target !== event.currentTarget) return
  if (event.isComposing || event.keyCode === 229) return
  if (!dirData) return

  if (event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    void dirHandleClick()
    return
  }

  if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    if (isDialogListType(dirData)) {
      if (!props.suppressHighlight && props.uuid === runtime.dialogSelectedSongListUUID) {
        dirHandleDblClick()
      } else {
        void dirHandleClick()
      }
      return
    }
    void dirHandleClick()
    return
  }

  if (event.key === 'F2') {
    if (!dirData.dirName || renameDivShow.value) return
    event.preventDefault()
    event.stopPropagation()
    void handleDialogTriggerRename(props.uuid)
    return
  }

  if (event.key === 'ArrowRight') {
    if (dirData.type !== 'dir') return
    event.preventDefault()
    event.stopPropagation()
    if (!dirChildShow.value) {
      dirChildRendered.value = true
      dirChildShow.value = true
      return
    }
    const items = getVisibleTreeItems()
    const index = rowEl.value ? items.indexOf(rowEl.value) : -1
    if (index >= 0 && index + 1 < items.length) {
      items[index + 1]?.focus()
    }
    return
  }

  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    event.stopPropagation()
    if (dirData.type === 'dir' && dirChildShow.value) {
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
    const items = getVisibleTreeItems()
    const index = rowEl.value ? items.indexOf(rowEl.value) : -1
    if (!items.length || index < 0) return
    let nextIndex = index
    if (event.key === 'ArrowDown') nextIndex = Math.min(items.length - 1, index + 1)
    else if (event.key === 'ArrowUp') nextIndex = Math.max(0, index - 1)
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = items.length - 1
    if (nextIndex !== index) {
      event.preventDefault()
      event.stopPropagation()
      items[nextIndex]?.focus()
    }
  }
}
//------------------------------------

const dragState = reactive<DragState>({
  dragApproach: ''
})

const dialogLibraryName = computed(() => String(props.libraryName || ''))
const isTreeReorderAllowed = computed(() => {
  void libraryTreeSortRuleVersion.value
  return isLibraryTreeManualSort(dialogLibraryName.value)
})
const canStartDialogItemDrag = computed(() => {
  return !!dirData?.dirName && !renameDivShow.value && isTreeReorderAllowed.value
})
const dialogGhostKey = computed(() => `dialog:${props.uuid}`)

const notifyAutoSortBlocksDrag = (clientX: number, clientY: number) => {
  if (isTreeReorderAllowed.value) return
  showNearMouseTip(clientX, clientY, t('playlist.sortAutoBlocksDrag'))
}

const dragstart = async (event: DragEvent) => {
  const source = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  if (!isTreeReorderAllowed.value) {
    event.preventDefault()
    notifyAutoSortBlocksDrag(event.clientX, event.clientY)
    return
  }
  if (event.isTrusted) hideTreeDragImage(event)
  startTreeGhostDrag(event, dialogGhostKey.value, source, {
    title: dirData?.dirName || '',
    kind: resolveTreeGhostKind(dirData?.type)
  })
  event.target?.addEventListener(
    'dragend',
    () => {
      runtime.dragItemData = null
      clearTreeGhostDrag()
    },
    { once: true }
  )
  const shouldDelete = await handleDragStart(event, props.uuid)
  if (shouldDelete) {
    runtime.dragItemData = null
    clearTreeGhostDrag()
  }
}

const dragover = (e: DragEvent) => {
  if (runtime.dragItemData && !isTreeReorderAllowed.value) {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    dragState.dragApproach = ''
    return
  }
  handleDragOver(e, dirData, dragState)
}

const dragenter = (e: DragEvent) => {
  if (runtime.dragItemData && !isTreeReorderAllowed.value) {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    dragState.dragApproach = ''
    return
  }
  handleDragEnter(e, dirData, dragState)
}

const dragleave = (e: DragEvent) => {
  if (
    e.currentTarget instanceof HTMLElement &&
    e.relatedTarget instanceof Node &&
    e.currentTarget.contains(e.relatedTarget)
  ) {
    return
  }
  handleDragLeave(dragState)
}

const drop = async (e: DragEvent) => {
  if (runtime.dragItemData && !isTreeReorderAllowed.value) {
    dragState.dragApproach = ''
    runtime.dragItemData = null
    return
  }
  await handleDrop(e, dirData, dragState, fatherDirData)
}

const indentWidth = ref(0)
let depth = libraryUtils.getDepthByUuid(props.uuid)
if (depth === undefined) {
  throw new Error(`depth error: ${JSON.stringify(depth)}`)
}
indentWidth.value = (depth - 2) * 10

// 歌单曲目数量（对话框）
const trackCount = ref<number | null>(null)
let fetchingCount = false
async function ensureTrackCount() {
  if (!runtime.setting.showPlaylistTrackCount) return
  if (fetchingCount) return
  if (dirData?.type !== 'songList') return
  // 未命名的临时歌单没有真实目录，避免把父目录当作歌单目录而统计成总数
  if (!dirData?.dirName) {
    trackCount.value = null
    return
  }
  try {
    fetchingCount = true
    const songListPath = libraryUtils.findDirPathByUuid(props.uuid)
    const count = await window.electron.ipcRenderer.invoke('getSongListTrackCount', songListPath)
    if (typeof count === 'number' && Number.isFinite(count)) trackCount.value = count
  } catch {
    // 保留上一次成功读取的数量。
  } finally {
    fetchingCount = false
  }
}

onMounted(() => {
  ensureTrackCount()
  // 当父组件要求抑制高亮（通常表示当前在“最近使用”区域高亮）时，避免树区自动滚动
  if (props.suppressHighlight) return
  if (runtime.dialogSelectedSongListUUID === props.uuid) {
    nextTick(() => {
      try {
        rowEl.value?.scrollIntoView?.({ block: 'nearest' })
      } catch {}
    })
  }
})

// 200ms 去抖 + 去重刷新（对话框）
let debounceTimer: ReturnType<typeof setTimeout> | null = null
const pendingSet = new Set<string>()
const handlePlaylistContentChanged = (payload: unknown) => {
  try {
    const resolvedPayload =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as PlaylistContentChangedPayload)
        : {}
    const uuids: string[] = (resolvedPayload.uuids || []).filter(Boolean)
    for (const u of uuids) pendingSet.add(u)
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      if (pendingSet.has(props.uuid)) {
        // 对话框里若当前即为打开/高亮的歌单，也可以不经 IPC。此处直接刷一次即可。
        ensureTrackCount()
      }
      pendingSet.clear()
    }, 200)
  } catch {}
}
emitter.on('playlistContentChanged', handlePlaylistContentChanged)

onUnmounted(() => {
  disposed = true
  emitter.off('collapseButtonHandleClick', handleCollapseButtonClick)
  emitter.off('dialog/trigger-rename', handleDialogTriggerRename)
  emitter.off('playlistContentChanged', handlePlaylistContentChanged)
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  pendingSet.clear()
})

// --- 筛选：仅歌单名匹配 + 自动展开包含匹配歌单的文件夹（对话框树） ---
const keyword = computed(() =>
  String(props.filterText || '')
    .trim()
    .toLowerCase()
)
const matchesSelf = computed(() => {
  if (!keyword.value) return true
  return isDialogListType(dirData) && dirData?.dirName?.toLowerCase().includes(keyword.value)
})
function hasMatchingDescendant(node?: IDir | null): boolean {
  if (!keyword.value) return true
  if (!node?.children) return false
  for (const c of node.children) {
    if (isDialogListType(c) && c.dirName?.toLowerCase().includes(keyword.value)) return true
    if (c.type === 'dir' && hasMatchingDescendant(c)) return true
  }
  return false
}
const shouldShow = computed(() => {
  if (!keyword.value) return true
  return matchesSelf.value || hasMatchingDescendant(dirData)
})
watch(keyword, () => {
  if (!keyword.value) return
  if (dirData?.type === 'dir' && hasMatchingDescendant(dirData)) {
    dirChildRendered.value = true
    dirChildShow.value = true
  }
})

const displayedFolderChildren = computed(() => {
  const children = dirData?.children
  if (!children?.length) return []
  void libraryTreeSortRuleVersion.value
  void libraryTreeTrackCountVersion.value
  return sortLibraryTreeChildren(children, getLibraryTreeSortRule(String(props.libraryName || '')))
})

// 选中项变化时，若当前组件对应项被选中，使其滚动到可视区域内（对话框）
// 当 suppressHighlight 为 true（近期区高亮）时，不在树区触发自动滚动
watch(
  () => [runtime.dialogSelectedSongListUUID, props.suppressHighlight] as const,
  async ([newVal, suppress]) => {
    if (suppress) return
    if (newVal === props.uuid) {
      await nextTick()
      try {
        rowEl.value?.scrollIntoView?.({ block: 'nearest' })
      } catch {}
    }
  }
)
</script>
<template>
  <div
    v-show="shouldShow"
    ref="rowEl"
    class="mainBody"
    role="treeitem"
    tabindex="0"
    :aria-expanded="dirData.type === 'dir' ? dirChildShow : undefined"
    :aria-selected="!props.suppressHighlight && props.uuid == runtime.dialogSelectedSongListUUID"
    style="display: flex; box-sizing: border-box"
    :style="{
      paddingLeft: (props.needPaddingLeft ? indentWidth : 0) + 'px',
      '--tree-drag-indent': (props.needPaddingLeft ? indentWidth : 0) + 'px'
    }"
    :draggable="canStartDialogItemDrag"
    :class="{
      rightClickBorder: rightClickMenuShow,
      borderTop: dragState.dragApproach == 'top',
      borderBottom: dragState.dragApproach == 'bottom',
      borderCenter: dragState.dragApproach == 'center',
      'is-ghost-slot': treeGhostDraggingUuid === dialogGhostKey,
      selectedDir: !props.suppressHighlight && props.uuid == runtime.dialogSelectedSongListUUID
    }"
    @contextmenu.stop="contextmenuEvent"
    @click.stop="dirHandleClick()"
    @dblclick="dirHandleDblClick()"
    @keydown="handleRowKeydown"
    @dragover.stop.prevent="dragover"
    @dragstart.stop="dragstart"
    @dragenter.stop.prevent="dragenter"
    @drop.stop="drop"
    @dragleave.stop="dragleave"
  >
    <div class="prefixIcon">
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
      <img
        v-if="isDialogListType(dirData) && runtime.creatingSongListUUID !== props.uuid"
        style="width: 13px; height: 13px"
        :src="listIcon"
        class="songlist-icon"
      />
      <div
        v-if="isDialogListType(dirData) && runtime.creatingSongListUUID === props.uuid"
        class="loading"
      ></div>
    </div>
    <div style="height: 23px; width: calc(100% - 20px)">
      <div v-if="dirData.dirName && !renameDivShow" class="nameRow">
        <span
          ref="nameTextRef"
          class="nameText"
          :class="{
            'nameText--with-count': showCountBadge,
            'nameText--mixtape': dirData.type === 'mixtapeList'
          }"
          @mouseenter="nameTextHovered = true"
          @mouseleave="nameTextHovered = false"
          >{{ dirData.dirName }}</span
        >
        <bubbleBox
          v-if="nameTextHovered && dirData.dirName"
          :dom="nameTextRef || undefined"
          :title="dirData.dirName"
          :only-when-overflow="onlyShowBubbleWhenOverflow"
        />
        <bubbleBoxTrigger
          v-if="showCountBadge"
          tag="span"
          class="countBadge"
          :title="t('tracks.title')"
        >
          {{ trackCount }}
        </bubbleBoxTrigger>
      </div>
      <div v-if="!dirData.dirName">
        <input
          ref="myInput"
          v-model="operationInputValue"
          class="myInput"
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
    v-if="dirData.type == 'dir' && dirChildRendered"
    v-show="dirChildShow"
    style="width: 100%; box-sizing: border-box"
  >
    <template v-for="item of displayedFolderChildren" :key="item.uuid">
      <dialogLibraryItem
        :uuid="item.uuid"
        :library-name="props.libraryName"
        :filter-text="props.filterText"
        :suppress-highlight="props.suppressHighlight"
        @mark-tree-selected="emits('markTreeSelected')"
        @dbl-click-song-list="emits('dblClickSongList')"
        @set-create-failed="emits('setCreateFailed')"
      />
    </template>
  </div>
</template>
<style lang="scss" scoped src="./dialogLibraryItem.scss"></style>
