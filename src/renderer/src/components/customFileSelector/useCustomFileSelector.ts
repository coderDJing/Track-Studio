import {
  RendererFilePathMap,
  RendererFilePathSet,
  sameRendererFilePath
} from '@renderer/utils/filePathComparison'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { keepTabInContainer } from '@renderer/composables/useDialogFocus'
import { computed, nextTick, onUnmounted, reactive, ref, shallowRef, triggerRef, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import utils from '@renderer/utils/utils'
import audioFileIcon from '@renderer/assets/audioFile.svg?asset'
import folderIcon from '@renderer/assets/folder.svg?asset'
import desktopIcon from '@renderer/assets/desktop.svg?asset'
import diskIcon from '@renderer/assets/disk.svg?asset'
import type {
  CustomFileSelectorEmits,
  CustomFileSelectorProps,
  FileSystemItem,
  SelectedItem
} from './types'

type DriveInfo = {
  name: string
  path: string
  size?: number
}

type RawDirectoryItem = {
  name: string
  path: string
  isDirectory: boolean
}

type FileSizeResult = {
  path: string
  size: number | null
}

const PATH_STORAGE_KEY = 'fileSelector_lastPath'
const DIRECTORY_CLICK_DELAY = 200
const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const scrollbarOptions = {
  scrollbars: {
    autoHide: 'leave' as const,
    autoHideDelay: 50,
    clickScroll: true
  } as const,
  overflow: {
    x: 'hidden',
    y: 'scroll'
  } as const
}

const getLastUsedPath = (): string => {
  try {
    return localStorage.getItem(PATH_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

const saveLastUsedPath = (path: string) => {
  try {
    localStorage.setItem(PATH_STORAGE_KEY, path)
  } catch {
    // 本地存储不可用时不影响文件选择器主流程。
  }
}

const getParentPath = (inputPath: string): string => {
  const normalized = inputPath.replace(/[\\/]+$/, '')
  if (!normalized || /^[A-Za-z]:$/.test(normalized)) return ''

  const separatorIndex = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  if (separatorIndex < 0) return ''
  if (separatorIndex === 2 && /^[A-Za-z]:/.test(normalized)) {
    return normalized.slice(0, 2)
  }
  return normalized.slice(0, separatorIndex)
}

const getPathName = (path: string): string => {
  const parts = path.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] || path
}

const findExistingPath = async (startPath: string): Promise<string> => {
  if (!startPath) return ''

  let currentPath = startPath
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const exists = await window.electron.ipcRenderer.invoke('check-path-exists', currentPath)
      if (exists) return currentPath
    } catch {
      // 继续尝试上级目录。
    }

    const parentPath = getParentPath(currentPath)
    if (!parentPath || sameRendererFilePath(parentPath, currentPath)) break
    currentPath = parentPath
  }

  return ''
}

const sortDirectoryItems = (items: FileSystemItem[]) =>
  items.sort((left, right) => {
    if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
    return nameCollator.compare(left.name, right.name)
  })

export function useCustomFileSelector(
  props: CustomFileSelectorProps,
  emit: CustomFileSelectorEmits
) {
  const runtime = useRuntimeStore()
  const uuid = uuidV4()
  const currentPath = ref('')
  const fileTree = shallowRef<FileSystemItem[]>([])
  const selectedItems = shallowRef<SelectedItem[]>([])
  const selectedPathSet = new RendererFilePathSet()
  const knownItemTypes = new RendererFilePathMap<FileSystemItem['type']>()
  const selectionRevision = ref(0)
  const selectedFilesCount = ref(0)
  const selectedFoldersCount = ref(0)
  const searchQuery = ref('')
  const isLoading = ref(false)
  const directoryLoadFailed = ref(false)
  const attemptedPath = ref('')
  const selectionEdited = ref(false)
  const hasPendingDirectorySelection = ref(false)
  const lastActiveIndex = ref<number | null>(null)
  const anchorIndex = ref<number | null>(null)
  const modalRef = ref<HTMLDivElement | null>(null)
  const fileListRef = ref<HTMLDivElement | null>(null)
  const fileSizeByPath = reactive(new Map<string, number | null>())
  const pendingFileSizePaths = new Set<string>()

  let directoryLoadRequestId = 0
  let visibilityGeneration = 0
  let scopeActive = false
  let opener: HTMLElement | null = null
  let fileSizeRequestGeneration = 0
  let directorySelectionTimer: ReturnType<typeof setTimeout> | null = null
  let pendingDirectorySelection: { item: FileSystemItem; extendRange: boolean } | null = null
  let scrollToIndexHandler: ((index: number) => void) | null = null
  let lastLocationRequest: (() => string | Promise<string>) | null = null

  const visible = computed({
    get: () => props.visible,
    set: (value) => emit('update:visible', value)
  })

  const filteredTree = computed(() => {
    const query = searchQuery.value.trim().toLocaleLowerCase()
    if (!query) return fileTree.value
    return fileTree.value.filter((item) => item.name.toLocaleLowerCase().includes(query))
  })

  const filteredIndexByPath = computed(() => {
    const indexByPath = new RendererFilePathMap<number>()
    filteredTree.value.forEach((item, index) => indexByPath.set(item.path, index))
    return indexByPath
  })

  const selectedCount = computed(() => selectedItems.value.length)
  const willUseCurrentFolder = computed(
    () =>
      selectedCount.value === 0 &&
      !hasPendingDirectorySelection.value &&
      !selectionEdited.value &&
      !directoryLoadFailed.value &&
      Boolean(currentPath.value)
  )
  const canConfirm = computed(
    () =>
      !isLoading.value &&
      (selectedCount.value > 0 || hasPendingDirectorySelection.value || willUseCurrentFolder.value)
  )
  const confirmDisabledHint = computed(() => {
    if (isLoading.value) return t('fileSelector.loading')
    if (!canConfirm.value) return t('fileSelector.selectAtLeastOneHint')
    return ''
  })
  const canNavigateUp = computed(
    () =>
      !isLoading.value &&
      Boolean(currentPath.value || (directoryLoadFailed.value && attemptedPath.value))
  )

  const getFlatItems = () => filteredTree.value
  const findItemIndex = (target: Pick<FileSystemItem, 'path'>) =>
    filteredIndexByPath.value.get(target.path) ?? -1

  const setScrollToIndexHandler = (handler: ((index: number) => void) | null) => {
    scrollToIndexHandler = handler
  }

  const adjustScrollToItem = (index: number) => {
    if (index >= 0) scrollToIndexHandler?.(index)
  }

  const setActiveIndex = (index: number) => {
    lastActiveIndex.value = index
    adjustScrollToItem(index)
  }

  const getItemSize = (item: FileSystemItem | SelectedItem): number | null | undefined => {
    if (typeof item.size === 'number' || item.size === null) return item.size
    return fileSizeByPath.get(item.path)
  }

  const createSelectedItem = (item: FileSystemItem): SelectedItem => {
    knownItemTypes.set(item.path, item.type)
    return { name: item.name, path: item.path, type: item.type, size: getItemSize(item) }
  }

  const addSelection = (item: FileSystemItem) => {
    if (selectedPathSet.has(item.path)) return

    selectedPathSet.add(item.path)
    selectedItems.value.push(createSelectedItem(item))
    triggerRef(selectedItems)
    selectionRevision.value++
    if (item.type === 'file') {
      selectedFilesCount.value++
    } else {
      selectedFoldersCount.value++
    }
  }

  const removeSelectionInternal = (path: string) => {
    if (!selectedPathSet.delete(path)) return
    selectionRevision.value++

    const existingIndex = selectedItems.value.findIndex((selected) =>
      sameRendererFilePath(selected.path, path)
    )
    if (existingIndex === -1) return
    const [removedItem] = selectedItems.value.splice(existingIndex, 1)
    triggerRef(selectedItems)
    if (removedItem?.type === 'file') {
      selectedFilesCount.value = Math.max(0, selectedFilesCount.value - 1)
    } else if (removedItem) {
      selectedFoldersCount.value = Math.max(0, selectedFoldersCount.value - 1)
    }
  }

  const clearSelectionInternal = () => {
    selectedPathSet.clear()
    selectionRevision.value++
    selectedItems.value = []
    selectedFilesCount.value = 0
    selectedFoldersCount.value = 0
  }

  const replaceSelection = (items: readonly FileSystemItem[]) => {
    const nextItems: SelectedItem[] = []
    let fileCount = 0
    let folderCount = 0

    selectedPathSet.clear()
    for (const item of items) {
      if (selectedPathSet.has(item.path)) continue
      if (!props.allowMixedSelection && nextItems.length > 0 && nextItems[0].type !== item.type) {
        continue
      }
      selectedPathSet.add(item.path)
      nextItems.push(createSelectedItem(item))
      if (item.type === 'file') fileCount++
      else folderCount++
      if (!props.multiSelect) break
    }

    selectedItems.value = nextItems
    selectedFilesCount.value = fileCount
    selectedFoldersCount.value = folderCount
    selectionRevision.value++
  }

  const clearSelection = () => {
    clearPendingDirectorySelection()
    selectionEdited.value = true
    clearSelectionInternal()
    anchorIndex.value = null
  }

  const removeSelectionByPath = (path: string) => {
    clearPendingDirectorySelection()
    selectionEdited.value = true
    removeSelectionInternal(path)
    if (selectedItems.value.length === 0) anchorIndex.value = null
  }

  const isItemSelected = (item: Pick<FileSystemItem, 'path'>) => {
    void selectionRevision.value
    return selectedPathSet.has(item.path)
  }

  const clearPendingDirectorySelection = () => {
    if (directorySelectionTimer) {
      clearTimeout(directorySelectionTimer)
      directorySelectionTimer = null
    }
    pendingDirectorySelection = null
    hasPendingDirectorySelection.value = false
  }

  const selectVisibleRange = (start: number, end: number) => {
    const otherItems = selectedItems.value.filter((item) => findItemIndex(item) < 0)
    const range = getFlatItems().slice(Math.min(start, end), Math.max(start, end) + 1)
    const rangeType = selectedItems.value[0]?.type ?? getFlatItems()[start]?.type
    selectionEdited.value = true
    replaceSelection([
      ...otherItems,
      ...range.filter((item) => props.allowMixedSelection || item.type === rangeType)
    ])
  }

  const toggleItemSelection = (item: FileSystemItem, extendRange: boolean) => {
    const index = findItemIndex(item)
    if (index < 0) return
    if (props.multiSelect && extendRange && anchorIndex.value !== null) {
      selectVisibleRange(anchorIndex.value, index)
      return
    }
    if (props.multiSelect && !props.allowMixedSelection && selectedItems.value.length > 0) {
      if (selectedItems.value[0].type !== item.type) return
    }

    selectionEdited.value = true
    anchorIndex.value = index
    if (!props.multiSelect) replaceSelection([item])
    else if (isItemSelected(item)) removeSelectionInternal(item.path)
    else addSelection(item)
  }

  const commitPendingDirectorySelection = () => {
    const pending = pendingDirectorySelection
    clearPendingDirectorySelection()
    if (pending) toggleItemSelection(pending.item, pending.extendRange)
  }

  const handleItemClick = (item: FileSystemItem, index: number, event: MouseEvent) => {
    if (event.button !== 0 || isLoading.value) return
    fileListRef.value?.focus({ preventScroll: true })
    setActiveIndex(index)

    if (pendingDirectorySelection && pendingDirectorySelection.item !== item) {
      commitPendingDirectorySelection()
    }
    if (item.type === 'directory') {
      clearPendingDirectorySelection()
      pendingDirectorySelection = { item, extendRange: event.shiftKey }
      hasPendingDirectorySelection.value = true
      directorySelectionTimer = setTimeout(commitPendingDirectorySelection, DIRECTORY_CLICK_DELAY)
      return
    }

    toggleItemSelection(item, event.shiftKey)
  }

  const readDirectory = async (dirPath: string): Promise<FileSystemItem[]> => {
    const items: RawDirectoryItem[] = await window.electron.ipcRenderer.invoke(
      'read-directory',
      dirPath
    )
    return sortDirectoryItems(
      items.map((item) => ({
        name: item.name,
        path: item.path,
        type: item.isDirectory ? 'directory' : 'file',
        size: item.isDirectory ? null : undefined
      }))
    )
  }

  const getDesktopPath = (userHome: string): string => {
    if (runtime.setting.platform === 'win32') return `${userHome}\\Desktop`
    return `${userHome}/Desktop`
  }

  const readDrives = async (): Promise<FileSystemItem[]> => {
    const [drives, userHome]: [DriveInfo[], string] = await Promise.all([
      window.electron.ipcRenderer.invoke('get-drives'),
      window.electron.ipcRenderer.invoke('get-user-home')
    ])
    return [
      {
        name: t('fileSelector.desktop'),
        path: getDesktopPath(userHome),
        type: 'directory',
        size: null,
        isSpecial: true
      },
      ...drives.map((drive) => ({
        name: drive.name,
        path: drive.path,
        type: 'directory' as const,
        size: drive.size ?? null
      }))
    ]
  }

  const loadLocation = async (resolvePath: () => string | Promise<string>) => {
    const requestId = ++directoryLoadRequestId
    const previousQuery = searchQuery.value
    lastLocationRequest = resolvePath
    clearPendingDirectorySelection()
    directoryLoadFailed.value = false
    attemptedPath.value = ''
    isLoading.value = true
    try {
      const path = await resolvePath()
      if (requestId !== directoryLoadRequestId || !props.visible) return
      attemptedPath.value = path
      const items = await (path ? readDirectory(path) : readDrives())
      if (requestId !== directoryLoadRequestId || !props.visible) return

      fileTree.value = items
      currentPath.value = path
      if (path) saveLastUsedPath(path)
      if (searchQuery.value === previousQuery) searchQuery.value = ''
      lastActiveIndex.value = null
      anchorIndex.value = null
    } catch (error) {
      if (requestId === directoryLoadRequestId && props.visible) {
        directoryLoadFailed.value = true
        console.error('加载目录失败:', error)
      }
    } finally {
      if (requestId === directoryLoadRequestId) isLoading.value = false
    }
  }

  const handleItemDoubleClick = (item: FileSystemItem) => {
    if (item.type === 'directory' && !isLoading.value) void loadLocation(() => item.path)
  }

  const markInitialSelections = () => {
    const currentItemByPath = new RendererFilePathMap(
      fileTree.value.map((item) => [item.path, item])
    )
    const initialItems = props.initialSelectedPaths.map(
      (path): FileSystemItem =>
        currentItemByPath.get(path) ?? {
          name: getPathName(path),
          path,
          type: knownItemTypes.get(path) ?? 'file'
        }
    )
    replaceSelection(initialItems)
  }

  const navigateUp = () => {
    if (canNavigateUp.value) {
      const parentPath = getParentPath(currentPath.value || attemptedPath.value)
      fileListRef.value?.focus({ preventScroll: true })
      void loadLocation(() => parentPath)
    }
  }

  const retryLocation = () => {
    if (lastLocationRequest && !isLoading.value) void loadLocation(lastLocationRequest)
    fileListRef.value?.focus({ preventScroll: true })
  }

  const requestFileSizes = async (items: readonly FileSystemItem[]) => {
    if (!props.visible || isLoading.value) return
    const filePaths = items
      .filter(
        (item) =>
          item.type === 'file' &&
          item.size === undefined &&
          !fileSizeByPath.has(item.path) &&
          !pendingFileSizePaths.has(item.path)
      )
      .map((item) => item.path)

    if (filePaths.length === 0) return
    const requestGeneration = fileSizeRequestGeneration
    filePaths.forEach((path) => pendingFileSizePaths.add(path))

    try {
      const results = (await window.electron.ipcRenderer.invoke(
        'get-file-sizes',
        filePaths
      )) as FileSizeResult[]
      if (requestGeneration !== fileSizeRequestGeneration) return
      for (const result of results) {
        fileSizeByPath.set(result.path, result.size)
      }
    } catch (error) {
      console.error('读取文件大小失败:', error)
    } finally {
      if (requestGeneration === fileSizeRequestGeneration) {
        filePaths.forEach((path) => pendingFileSizePaths.delete(path))
      }
    }
  }

  const formatFileSize = (bytes: number) => {
    const units = ['B', 'KB', 'MB', 'GB']
    let size = Math.max(0, bytes)
    let unitIndex = 0
    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024
      unitIndex++
    }
    return `${size.toFixed(1)} ${units[unitIndex]}`
  }

  const isDrive = (item: FileSystemItem) => item.name.includes(':') || item.isSpecial === true

  const getItemIcon = (item: FileSystemItem | SelectedItem) => {
    if ('isSpecial' in item && item.isSpecial) return desktopIcon
    if (item.type === 'directory') return isDrive(item as FileSystemItem) ? diskIcon : folderIcon
    return audioFileIcon
  }

  const confirm = () => {
    if (isLoading.value) return
    commitPendingDirectorySelection()
    const selectedPaths = selectedItems.value.map((item) => item.path)
    if (
      selectedPaths.length === 0 &&
      !selectionEdited.value &&
      !directoryLoadFailed.value &&
      currentPath.value
    ) {
      selectedPaths.push(currentPath.value)
      knownItemTypes.set(currentPath.value, 'directory')
    }
    if (selectedPaths.length === 0) return
    emit('confirm', selectedPaths)
    visible.value = false
  }

  const cancel = () => {
    emit('cancel')
    visible.value = false
  }

  const handleWindowFallbackKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    if (runtime.hotkeysScopesHeap.at(-1) !== uuid) return
    const dialog = modalRef.value
    if (!dialog) return
    const active = document.activeElement
    if (active instanceof Node && dialog.contains(active)) return
    if (
      event.key === 'Escape' &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.repeat
    ) {
      runDialogShortcut(event, cancel)
      return
    }
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      keepTabInContainer(dialog, event)
    }
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey) return
    if (runtime.hotkeysScopesHeap.at(-1) !== uuid) return
    const command = event.ctrlKey || event.metaKey
    if (event.key === 'Escape' && !command && !event.shiftKey) {
      runDialogShortcut(event, cancel)
      return
    }
    const eventTarget = event.target
    if (
      !(eventTarget instanceof HTMLElement) ||
      eventTarget.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
      )
    ) {
      return
    }
    if (!command && !event.shiftKey && event.key.toLowerCase() === 'e') {
      runDialogShortcut(event, confirm)
      return
    }
    if (eventTarget !== fileListRef.value && eventTarget !== modalRef.value) return
    if (isLoading.value) return

    const items = getFlatItems()
    const currentIndex = lastActiveIndex.value
    if (event.key === 'Enter' && !command && !event.shiftKey) {
      const item = currentIndex === null ? undefined : items[currentIndex]
      runDialogShortcut(event, () => {
        if (item?.type === 'directory') handleItemDoubleClick(item)
        else confirm()
      })
      return
    }
    if (items.length === 0) return

    let newIndex: number

    switch (event.key) {
      case 'ArrowUp':
        newIndex = currentIndex === null ? items.length - 1 : Math.max(0, currentIndex - 1)
        break
      case 'ArrowDown':
        newIndex = Math.min(items.length - 1, (currentIndex ?? -1) + 1)
        break
      case 'PageUp':
        newIndex = Math.max(0, (currentIndex ?? 0) - 10)
        break
      case 'PageDown':
        newIndex = Math.min(items.length - 1, (currentIndex ?? 0) + 10)
        break
      case 'Home':
        newIndex = 0
        break
      case 'End':
        newIndex = items.length - 1
        break
      case 'a':
      case 'A':
        if (command && !event.shiftKey) {
          runDialogShortcut(event, () => {
            if (props.multiSelect) selectVisibleRange(0, items.length - 1)
          })
        }
        return
      case ' ':
        runDialogShortcut(event, () => {
          const index = currentIndex ?? 0
          setActiveIndex(index)
          toggleItemSelection(items[index], event.shiftKey)
        })
        return
      default:
        return
    }

    event.preventDefault()
    event.stopPropagation()
    commitPendingDirectorySelection()
    setActiveIndex(newIndex)
    if (event.shiftKey && props.multiSelect) {
      anchorIndex.value ??= currentIndex ?? newIndex
      selectVisibleRange(anchorIndex.value, newIndex)
    }
  }

  const finishSession = () => {
    directoryLoadRequestId++
    fileSizeRequestGeneration++
    clearPendingDirectorySelection()
    clearSelectionInternal()
    fileSizeByPath.clear()
    pendingFileSizePaths.clear()
    lastLocationRequest = null
    isLoading.value = false
    window.removeEventListener('keydown', handleWindowFallbackKeydown, true)
    utils.delHotkeysScope(uuid)
    scopeActive = false
    const previousFocus = opener
    opener = null
    if (previousFocus?.isConnected && document.activeElement === document.body) {
      previousFocus.focus({ preventScroll: true })
    }
  }

  watch(
    () => props.visible,
    async (newVisible) => {
      const generation = ++visibilityGeneration
      if (!newVisible) {
        await nextTick()
        if (scopeActive && generation === visibilityGeneration) finishSession()
        return
      }

      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
      if (!scopeActive) {
        utils.setHotkeysScpoe(uuid)
        window.addEventListener('keydown', handleWindowFallbackKeydown, true)
      }
      scopeActive = true
      lastActiveIndex.value = null
      anchorIndex.value = null
      currentPath.value = ''
      searchQuery.value = ''
      selectionEdited.value = false
      fileTree.value = []
      markInitialSelections()
      const loading = loadLocation(() => findExistingPath(getLastUsedPath()))
      await nextTick()
      if (generation !== visibilityGeneration) return
      fileListRef.value?.focus({ preventScroll: true })
      await loading
      if (generation === visibilityGeneration && !selectionEdited.value) markInitialSelections()
    },
    { immediate: true }
  )

  watch(searchQuery, () => {
    clearPendingDirectorySelection()
    lastActiveIndex.value = null
    anchorIndex.value = null
  })

  onUnmounted(() => {
    visibilityGeneration++
    if (scopeActive) finishSession()
  })

  return {
    visible,
    currentPath,
    fileTree,
    selectedItems,
    searchQuery,
    isLoading,
    directoryLoadFailed,
    filteredTree,
    selectedCount,
    willUseCurrentFolder,
    canConfirm,
    confirmDisabledHint,
    selectedFilesCount,
    selectedFoldersCount,
    scrollbarOptions,
    handleItemClick,
    handleItemDoubleClick,
    handleKeyDown,
    removeSelectionByPath,
    clearSelection,
    confirm,
    cancel,
    modalRef,
    fileListRef,
    lastActiveIndex,
    shortcutScope: uuid,
    formatFileSize,
    getItemIcon,
    getItemSize,
    requestFileSizes,
    navigateUp,
    canNavigateUp,
    retryLocation,
    isDrive,
    isItemSelected,
    setScrollToIndexHandler
  }
}
