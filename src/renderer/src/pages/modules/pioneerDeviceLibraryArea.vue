<script setup lang="ts">
import PlaylistSearchClearButton from '@renderer/components/PlaylistSearchClearButton.vue'
import PlaylistCollapseButton from '@renderer/components/PlaylistCollapseButton.vue'
import { isSongCartDrag, reportSongCartTarget } from '@renderer/utils/songCart/songCartDragOut'
import { usePioneerUsbPlaylistDrop } from '@renderer/composables/rekordboxDesktop/usePioneerUsbPlaylistDrop'
import { isSeratoV4SourcePath } from '@shared/externalLibrary'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import pioneerDeviceLibraryItem from '@renderer/components/pioneerDeviceLibraryItem.vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import confirm from '@renderer/components/confirmDialog'
import openRekordboxDesktopCreateNodeDialog from '@renderer/components/rekordboxDesktopCreateNodeDialog'
import RekordboxDesktopWritingOverlay from '@renderer/components/RekordboxDesktopWritingOverlay.vue'
import { ensureRekordboxDesktopWriteAvailable } from '@renderer/utils/rekordboxDesktopWriteAvailability'
import {
  buildRekordboxSourceCacheKey,
  clearRekordboxSourceCachesByKind,
  setCachedRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import { t, externalLibraryTextKey } from '@renderer/utils/translate'
import { usePioneerUsbPlaylistDelete } from '@renderer/composables/rekordboxDesktop/usePioneerUsbPlaylistDelete'
import emitter from '@renderer/utils/mitt'
import { usePioneerPlaylistPaneNavigation } from './pioneerSongsArea/usePioneerPlaylistPaneNavigation'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import { copyPioneerNodeToLibrary } from '@renderer/composables/rekordboxDesktop/usePioneerCopyToLibrary'
import { copyPioneerPlaylistToMixtape } from '@renderer/composables/rekordboxDesktop/usePioneerCopyToMixtape'
import {
  getPioneerPlaylistImportSource,
  importPioneerPlaylistToSet
} from '@renderer/composables/rekordboxDesktop/usePioneerPlaylistImportToSet'
import { importCuratedArtistsFromPioneerSource } from '@renderer/composables/rekordboxDesktop/useImportCuratedArtists'
import { useUsbTreeEdit } from '@renderer/composables/rekordboxDesktop/useUsbTreeEdit'
import { usePioneerDeviceTreeDrag } from '@renderer/composables/rekordboxDesktop/usePioneerDeviceTreeDrag'
import { filterPlaylistTreeByName } from '@renderer/composables/rekordboxDesktop/filterPlaylistTree'
import { usePlayHistoryTree } from '@renderer/composables/playHistory/usePlayHistoryTree'
import { useExternalPlaylistActions } from '@renderer/composables/externalLibrary/useExternalPlaylistActions'
import { openSetDurationForRekordboxPlaylist } from '@renderer/utils/rekordboxPlaylistSetDuration'
import {
  collectRekordboxSimilarTracksSeeds,
  openBatchSimilarTracksDialogForSeeds
} from '@renderer/utils/similarTracksActions'
import {
  countNodeDescendants,
  findNodeById,
  isPlayablePlaylistNode,
  normalizeKeyword,
  sanitizeNodeName
} from '@renderer/composables/rekordboxDesktop/useRekordboxTreeUtils'
import type { IMenu, IPioneerPlaylistTreeNode } from '../../../../types/globals'
import type { RekordboxSourceLibraryType } from '@shared/rekordboxSources'
import type {
  RekordboxDesktopCreateEmptyPlaylistResponse,
  RekordboxDesktopCreateFolderResponse,
  RekordboxDesktopDeletePlaylistResponse,
  RekordboxDesktopRenamePlaylistResponse
} from '@shared/rekordboxDesktopPlaylist'
import { useCleanMissingFiles } from '@renderer/composables/rekordboxDesktop/useCleanMissingFiles'
import DjSavedFilterEntries from './librarySelectArea/DjSavedFilterEntries.vue'
import PioneerHistoryList from './librarySelectArea/PioneerHistoryList.vue'
import { isPlayHistorySessionNodeId } from '@shared/playHistory'
import {
  SEARCH_FOCUS_PRIORITY,
  SEARCH_FOCUS_WINDOW_SCOPE,
  useSearchFocusTarget
} from '@renderer/composables/useSearchFocus'

const runtime = useRuntimeStore()
const playlistSearch = ref('')
const playlistSearchInputRef = useTemplateRef<HTMLInputElement>('playlistSearchInputRef')
const clearPlaylistSearch = () => {
  sidebarSearch.value = ''
  playlistSearchInputRef.value?.focus()
}

useSearchFocusTarget({
  getInput: () => playlistSearchInputRef.value,
  scope: SEARCH_FOCUS_WINDOW_SCOPE,
  priority: SEARCH_FOCUS_PRIORITY.sidebar
})
const expandedFolderIds = ref<Set<number>>(new Set())
const dialogWriting = ref(false)
const localLibraryCopying = ref(false)
const isDesktopSource = computed(
  () => runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop'
)
const isExternalSource = computed(
  () =>
    Boolean(runtime.externalDjLibrary.selectedKind) &&
    runtime.externalDjLibrary.selectedSourceKey === runtime.pioneerDeviceLibrary.selectedSourceKey
)
const isSeratoSource = computed(
  () => isExternalSource.value && runtime.externalDjLibrary.selectedKind === 'serato'
)
const isTraktorSource = computed(
  () => isExternalSource.value && runtime.externalDjLibrary.selectedKind === 'traktor'
)
const isEngineDjSource = computed(
  () => isExternalSource.value && runtime.externalDjLibrary.selectedKind === 'engineDj'
)

const usesNestedPlaylists = computed(
  () =>
    isEngineDjSource.value ||
    (isSeratoSource.value && isSeratoV4SourcePath(runtime.externalDjLibrary.selectedSourcePath))
)
const sourceText = (rekordboxKey: string, seratoKey: string, values?: Record<string, unknown>) =>
  t(
    !isExternalSource.value
      ? rekordboxKey
      : externalLibraryTextKey(runtime.externalDjLibrary.selectedKind, seratoKey),
    values
  )
const playlistSourceKind = computed(() =>
  isExternalSource.value
    ? runtime.externalDjLibrary.selectedKind
    : runtime.pioneerDeviceLibrary.selectedSourceKind
)
const isCopyableSource = computed(() => !!playlistSourceKind.value)
const renameMenuKey = 'common.rename'
const deleteFolderMenuKey = 'rekordboxDesktop.deleteFolderAction'
const deletePlaylistMenuKey = 'playlist.deletePlaylist'

const title = computed(() => {
  if (runtime.pioneerDeviceLibrary.selectedSourceName) {
    return runtime.pioneerDeviceLibrary.selectedSourceName
  }
  if (isTraktorSource.value) return t('library.traktorLibrary')
  if (isEngineDjSource.value) return t('library.engineDjLibrary')
  if (isSeratoSource.value) return t('library.seratoLibrary')
  return isDesktopSource.value ? t('pioneer.desktopLibraryName') : 'Pioneer USB'
})
const originalTreeNodes = computed(() => runtime.pioneerDeviceLibrary.treeNodes || [])
const playHistoryNodes = usePlayHistoryTree()
const hasUsbHistoryView = computed(
  () =>
    !isExternalSource.value &&
    runtime.pioneerDeviceLibrary.selectedSourceKind === 'usb' &&
    playHistoryNodes.value.length > 0
)
const historyOpen = ref(false)
const historySearch = ref('')
watch(
  [
    () => runtime.pioneerDeviceLibrary.selectedSourceKey,
    () => runtime.pioneerDeviceLibrary.selectedLibraryType
  ],
  () => {
    historyOpen.value = isPlayHistorySessionNodeId(runtime.pioneerDeviceLibrary.selectedPlaylistId)
    historySearch.value = ''
  },
  { immediate: true }
)
const showingHistory = computed(() => hasUsbHistoryView.value && historyOpen.value)
const sidebarSearch = computed({
  get: () => (showingHistory.value ? historySearch.value : playlistSearch.value),
  set: (value: string) => {
    if (showingHistory.value) historySearch.value = value
    else playlistSearch.value = value
  }
})

const findExternalNode = (
  nodes: IPioneerPlaylistTreeNode[],
  externalId: string
): IPioneerPlaylistTreeNode | null => {
  for (const node of nodes) {
    if (node.externalId === externalId) return node
    const nested = findExternalNode(node.children || [], externalId)
    if (nested) return nested
  }
  return null
}

const runWithDialogWriting = async <T,>(task: () => Promise<T>): Promise<T> => {
  dialogWriting.value = true
  try {
    return await task()
  } finally {
    dialogWriting.value = false
  }
}

const usbTree = useUsbTreeEdit(runtime, () => isExternalSource.value, runWithDialogWriting)
const isEditableSource = computed(
  () => isDesktopSource.value || isExternalSource.value || usbTree.enabled.value
)

const runWithLocalLibraryCopying = async <T,>(task: () => Promise<T>): Promise<T> => {
  localLibraryCopying.value = true
  try {
    return await task()
  } finally {
    localLibraryCopying.value = false
  }
}

const syncRuntimeDesktopTree = (nodes: IPioneerPlaylistTreeNode[], preferredPlaylistId = 0) => {
  const sourceKey = String(runtime.pioneerDeviceLibrary.selectedSourceKey || '').trim()
  const rootPath = String(runtime.pioneerDeviceLibrary.selectedSourceRootPath || '').trim()
  if (!sourceKey || !rootPath) return
  if (isExternalSource.value) {
    const kind = runtime.externalDjLibrary.selectedKind
    if (kind) {
      setCachedRekordboxSourceTree(`external-library::${kind}::${sourceKey}`, nodes, {
        selectedPlaylistId: preferredPlaylistId
      })
    }
    runtime.pioneerDeviceLibrary.treeNodes = nodes
    runtime.pioneerDeviceLibrary.selectedPlaylistId = preferredPlaylistId
    return
  }

  const sourceCacheKey = buildRekordboxSourceCacheKey({
    sourceKind: 'desktop',
    sourceKey,
    rootPath,
    libraryType: runtime.pioneerDeviceLibrary.selectedLibraryType || 'masterDb'
  })
  setCachedRekordboxSourceTree(sourceCacheKey, nodes, {
    selectedPlaylistId: preferredPlaylistId
  })
  if (runtime.pioneerDeviceLibrary.selectedSourceKind !== 'desktop') return
  runtime.pioneerDeviceLibrary.treeNodes = nodes
  runtime.pioneerDeviceLibrary.selectedPlaylistId = preferredPlaylistId
}

const refreshDesktopTree = async (preferredPlaylistId = 0) => {
  if (isExternalSource.value) {
    const selectedBefore = findNodeById(
      originalTreeNodes.value,
      Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
    )
    const kind = runtime.externalDjLibrary.selectedKind
    const sourcePath = runtime.externalDjLibrary.selectedSourcePath
    if (!kind || !sourcePath) return
    const result = (await window.electron.ipcRenderer.invoke('external-library:load-tree', {
      kind,
      path: sourcePath
    })) as { treeNodes?: IPioneerPlaylistTreeNode[] }
    const treeNodes = Array.isArray(result?.treeNodes) ? result.treeNodes : []
    const preferredNode =
      preferredPlaylistId > 0 ? findNodeById(treeNodes, preferredPlaylistId) : null
    const currentSelectedNode = selectedBefore?.externalId
      ? findExternalNode(treeNodes, selectedBefore.externalId)
      : null
    const nextSelectedId =
      preferredPlaylistId > 0 && isPlayablePlaylistNode(preferredNode)
        ? preferredPlaylistId
        : isPlayablePlaylistNode(currentSelectedNode)
          ? currentSelectedNode.id
          : 0
    syncRuntimeDesktopTree(treeNodes, nextSelectedId)
    return
  }
  const result = (await window.electron.ipcRenderer.invoke(
    buildRekordboxSourceChannel('desktop', 'load-tree')
  )) as {
    treeNodes?: IPioneerPlaylistTreeNode[]
  }
  const treeNodes = Array.isArray(result?.treeNodes) ? result.treeNodes : []
  const preferredNode =
    preferredPlaylistId > 0 ? findNodeById(treeNodes, preferredPlaylistId) : null
  const currentSelectedNode =
    Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) > 0
      ? findNodeById(treeNodes, Number(runtime.pioneerDeviceLibrary.selectedPlaylistId))
      : null
  const nextSelectedId =
    preferredPlaylistId > 0 && isPlayablePlaylistNode(preferredNode)
      ? preferredPlaylistId
      : isPlayablePlaylistNode(currentSelectedNode)
        ? Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
        : 0
  syncRuntimeDesktopTree(treeNodes, nextSelectedId)
}

const showFailureDialog = async (message: string, logPath?: string) => {
  const content = [
    sourceText('rekordboxDesktop.failedReason', 'library.externalLibraryFailedReason', { message })
  ]
  if (logPath) {
    content.push(
      sourceText('rekordboxDesktop.failureLogHint', 'library.externalLibraryFailureLogHint', {
        path: logPath
      })
    )
  }
  await confirm({
    title: sourceText('rekordboxDesktop.failureTitle', 'library.seratoFailureTitle'),
    content,
    confirmShow: false,
    innerWidth: 620,
    innerHeight: 0,
    textAlign: 'left',
    canCopyText: Boolean(logPath)
  })
}

const getDialogErrorMessage = (error: unknown, fallback: string) => {
  if (error instanceof Error) {
    const message = String(error.message || '').trim()
    return message || fallback
  }
  return String(error || fallback)
}

const externalPlaylistActions = useExternalPlaylistActions({
  runtime,
  originalTreeNodes,
  playlistSearch,
  isExternalSource,
  isEditableSource,
  dialogWriting,
  runWithDialogWriting,
  refreshTree: refreshDesktopTree,
  showFailureDialog
})

const visibleTreeNodes = computed(() =>
  filterPlaylistTreeByName(
    [
      ...(hasUsbHistoryView.value ? [] : playHistoryNodes.value),
      ...originalTreeNodes.value.filter((node) => !node.isHistory)
    ],
    playlistSearch.value
  )
)

const showHint = computed(
  () =>
    !runtime.pioneerDeviceLibrary.loading &&
    !visibleTreeNodes.value.length &&
    !String(playlistSearch.value || '').trim()
)

const statusText = computed(() => {
  if (runtime.pioneerDeviceLibrary.loading) {
    if (isSeratoSource.value) return t('library.seratoLoadingPlaylistTree')
    if (isTraktorSource.value) return t('library.traktorLoadingPlaylistTree')
    if (isEngineDjSource.value) return t('library.engineDjLoadingPlaylistTree')
    if (isExternalSource.value) return t('library.externalLibraryLoadingTree')
    return isDesktopSource.value
      ? t('rekordboxDesktop.loadingPlaylistTree')
      : t('pioneer.loadingPlaylistTree')
  }
  if (String(playlistSearch.value || '').trim() && !visibleTreeNodes.value.length) {
    return t('pioneer.noMatchingPlaylists')
  }
  if (isSeratoSource.value) return t('library.seratoEmptyPlaylistTree')
  if (isTraktorSource.value) return t('library.traktorEmptyPlaylistTree')
  if (isEngineDjSource.value) return t('library.engineDjEmptyPlaylistTree')
  if (isExternalSource.value) return t('library.externalLibraryEmptyTree')
  return isDesktopSource.value
    ? t('rekordboxDesktop.emptyPlaylistTree')
    : t('pioneer.emptyPlaylistTree')
})

const createEmptyPlaylist = async (playlistName: string, parentId = 0) => {
  if (!isEditableSource.value || dialogWriting.value) return false
  if (usbTree.enabled.value)
    return usbTree.save({ type: 'create', parentId, isFolder: false, name: playlistName })
  if (isExternalSource.value)
    return await externalPlaylistActions.create('create-playlist', playlistName, parentId)
  return await runWithDialogWriting(async () => {
    if (!(await ensureRekordboxDesktopWriteAvailable('create'))) return false
    const response = (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'create-empty-playlist'),
      {
        playlistName,
        parentId
      }
    )) as RekordboxDesktopCreateEmptyPlaylistResponse

    if (!response.ok) {
      await showFailureDialog(response.summary.errorMessage, response.summary.logPath)
      return false
    }

    clearRekordboxSourceCachesByKind('desktop')
    playlistSearch.value = ''
    await refreshDesktopTree(response.summary.playlistId)
    return true
  })
}

const createFolder = async (folderName: string, parentId = 0) => {
  if (!isEditableSource.value || dialogWriting.value) return false
  if (usbTree.enabled.value)
    return usbTree.save({ type: 'create', parentId, isFolder: true, name: folderName })
  if (isExternalSource.value)
    return await externalPlaylistActions.create('create-folder', folderName, parentId)
  return await runWithDialogWriting(async () => {
    if (!(await ensureRekordboxDesktopWriteAvailable('create'))) return false
    const response = (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'create-folder'),
      {
        folderName,
        parentId
      }
    )) as RekordboxDesktopCreateFolderResponse

    if (!response.ok) {
      await showFailureDialog(response.summary.errorMessage, response.summary.logPath)
      return false
    }

    clearRekordboxSourceCachesByKind('desktop')
    playlistSearch.value = ''
    await refreshDesktopTree(Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0)
    const nextExpanded = new Set(expandedFolderIds.value)
    if (parentId > 0) nextExpanded.add(parentId)
    nextExpanded.add(response.summary.folderId)
    expandedFolderIds.value = nextExpanded
    return true
  })
}

const renameNode = async (node: IPioneerPlaylistTreeNode, nextName: string) => {
  if (!isEditableSource.value || dialogWriting.value) return false
  const playlistId = Number(node.id) || 0
  const name = sanitizeNodeName(nextName)
  if (playlistId <= 0 || !name) return false
  if (name === sanitizeNodeName(node.name)) return true

  if (usbTree.enabled.value)
    return usbTree.save({ type: 'rename', name, id: node.id, expectedName: node.name })
  if (isExternalSource.value) return await externalPlaylistActions.rename(node, name)
  return await runWithDialogWriting(async () => {
    if (!(await ensureRekordboxDesktopWriteAvailable('edit'))) return false
    const response = (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'rename-playlist'),
      {
        playlistId,
        name
      }
    )) as RekordboxDesktopRenamePlaylistResponse

    if (!response.ok) {
      await showFailureDialog(response.summary.errorMessage, response.summary.logPath)
      return false
    }

    clearRekordboxSourceCachesByKind('desktop')
    await refreshDesktopTree(Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || playlistId)
    return true
  })
}

const deleteNode = async (node: IPioneerPlaylistTreeNode) => {
  if (!isEditableSource.value || dialogWriting.value) return false
  const playlistId = Number(node.id) || 0
  if (playlistId <= 0) return false

  if (isExternalSource.value) return await externalPlaylistActions.remove(node)
  return await runWithDialogWriting(async () => {
    if (!(await ensureRekordboxDesktopWriteAvailable('edit'))) return false
    const response = (await window.electron.ipcRenderer.invoke(
      buildRekordboxSourceChannel('desktop', 'delete-playlist'),
      {
        playlistId
      }
    )) as RekordboxDesktopDeletePlaylistResponse

    if (!response.ok) {
      await showFailureDialog(response.summary.errorMessage, response.summary.logPath)
      return false
    }

    clearRekordboxSourceCachesByKind('desktop')
    const deletedSelected =
      Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) === playlistId ? 0 : undefined
    await refreshDesktopTree(deletedSelected ?? (response.summary.parentId || 0))
    return true
  })
}

const openCreatePlaylistDialog = async (parentId = 0, defaultValue = '') => {
  if (!isEditableSource.value || dialogWriting.value) return
  const sourceKey = runtime.pioneerDeviceLibrary.selectedSourceKey
  await openRekordboxDesktopCreateNodeDialog({
    dialogTitle: sourceText(
      'rekordboxDesktop.createPlaylistDialogTitle',
      'library.createSeratoPlaylistDialogTitle'
    ),
    placeholder: sourceText(
      'rekordboxDesktop.playlistNamePlaceholder',
      'library.seratoPlaylistNamePlaceholder'
    ),
    defaultValue,
    confirmText: t('common.create'),
    confirmCallback: async (value) => {
      if (!value || sourceKey !== runtime.pioneerDeviceLibrary.selectedSourceKey) return false
      return await createEmptyPlaylist(value, parentId)
    }
  })
}

const openCreateFolderDialog = async (parentId = 0) => {
  if (!isEditableSource.value || dialogWriting.value) return
  const sourceKey = runtime.pioneerDeviceLibrary.selectedSourceKey
  await openRekordboxDesktopCreateNodeDialog({
    dialogTitle: sourceText(
      'rekordboxDesktop.createFolderTitle',
      'library.createSeratoFolderTitle'
    ),
    placeholder: sourceText(
      'rekordboxDesktop.folderNamePlaceholder',
      'library.seratoFolderNamePlaceholder'
    ),
    confirmText: t('common.create'),
    confirmCallback: async (value) => {
      if (!value || sourceKey !== runtime.pioneerDeviceLibrary.selectedSourceKey) return false
      return await createFolder(value, parentId)
    }
  })
}

const openRenameNodeDialog = async (node: IPioneerPlaylistTreeNode) => {
  if (!isEditableSource.value || dialogWriting.value || node.isSmartPlaylist || node.isAllTracks)
    return
  const sourceKey = runtime.pioneerDeviceLibrary.selectedSourceKey
  await openRekordboxDesktopCreateNodeDialog({
    dialogTitle: node.isFolder
      ? sourceText('rekordboxDesktop.renameFolderTitle', 'library.renameSeratoFolderTitle')
      : sourceText('rekordboxDesktop.renamePlaylistTitle', 'library.renameSeratoPlaylistTitle'),
    placeholder: node.isFolder
      ? sourceText('rekordboxDesktop.folderNamePlaceholder', 'library.seratoFolderNamePlaceholder')
      : sourceText(
          'rekordboxDesktop.playlistNamePlaceholder',
          'library.seratoPlaylistNamePlaceholder'
        ),
    defaultValue: String(node.name || '').trim(),
    confirmText: t('common.rename'),
    confirmCallback: async (value) => {
      if (!value || sourceKey !== runtime.pioneerDeviceLibrary.selectedSourceKey) return false
      return await renameNode(node, value)
    }
  })
}

const confirmDeleteNode = async (node: IPioneerPlaylistTreeNode) => {
  if (!isEditableSource.value || dialogWriting.value || node.isSmartPlaylist || node.isAllTracks)
    return

  const lines = node.isFolder
    ? (() => {
        const descendants = countNodeDescendants(node)
        const content = [
          sourceText(
            'rekordboxDesktop.deleteFolderConfirmLine1',
            'library.deleteSeratoFolderConfirmLine1',
            { name: node.name }
          ),
          sourceText(
            'rekordboxDesktop.deleteFolderConfirmLine2',
            'library.deleteSeratoFolderConfirmLine2'
          )
        ]
        if (descendants.folderCount > 0 || descendants.playlistCount > 0) {
          content.push(
            sourceText(
              'rekordboxDesktop.deleteFolderDescendants',
              'library.deleteSeratoFolderDescendants',
              {
                folderCount: descendants.folderCount,
                playlistCount: descendants.playlistCount
              }
            )
          )
        }
        return content
      })()
    : [
        sourceText(
          'rekordboxDesktop.deletePlaylistConfirmLine1',
          'library.deleteSeratoPlaylistConfirmLine1',
          { name: node.name }
        ),
        sourceText(
          'rekordboxDesktop.deletePlaylistConfirmLine2',
          'library.deleteSeratoPlaylistConfirmLine2'
        )
      ]

  const result = await confirm({
    confirmText: t(
      node.isFolder ? 'rekordboxDesktop.deleteFolderAction' : 'playlist.deletePlaylist'
    ),
    title: node.isFolder
      ? sourceText('rekordboxDesktop.deleteFolderTitle', 'library.deleteSeratoFolderTitle')
      : sourceText('rekordboxDesktop.deletePlaylistTitle', 'library.deleteSeratoPlaylistTitle'),
    content: lines,
    innerWidth: 620,
    innerHeight: 0,
    textAlign: 'left'
  })
  if (result !== 'confirm') return
  await deleteNode(node)
}

const {
  dragSourceId,
  dragTarget,
  shouldSuppressClick,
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
} = usePioneerDeviceTreeDrag(
  originalTreeNodes,
  isDesktopSource,
  dialogWriting,
  playlistSearch,
  syncRuntimeDesktopTree,
  refreshDesktopTree,
  showFailureDialog,
  runWithDialogWriting,
  () => Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0,
  {
    enabled: computed(() => isExternalSource.value),
    kind: computed(() => runtime.externalDjLibrary.selectedKind),
    sourcePath: computed(() => runtime.externalDjLibrary.selectedSourcePath || '')
  },
  usbTree
)

const toggleFolder = (node: IPioneerPlaylistTreeNode) => {
  if (shouldSuppressClick()) return
  if (dialogWriting.value) return
  if (!node.isFolder && !node.acceptsChildPlaylists) return
  const next = new Set(expandedFolderIds.value)
  if (next.has(node.id)) next.delete(node.id)
  else next.add(node.id)
  expandedFolderIds.value = next
}
const usbPlaylistDrop = usePioneerUsbPlaylistDrop({
  runtime,
  enabled: computed(
    () => runtime.pioneerDeviceLibrary.selectedSourceKind === 'usb' && !isExternalSource.value
  ),
  rootPath: computed(() => runtime.pioneerDeviceLibrary.selectedSourceRootPath || ''),
  libraryType: computed(() => runtime.pioneerDeviceLibrary.selectedLibraryType || '')
})
const handlePlaylistDragOver = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  if (isSongCartDrag()) {
    event.stopPropagation()
    reportSongCartTarget(event, { kind: 'djPlaylist' })
    return
  }
  if (!usbPlaylistDrop.dragOver(event, node)) handleDragOverNode(event, node)
}
const handlePlaylistDrop = async (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  if (isSongCartDrag()) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (!(await usbPlaylistDrop.drop(event, node))) await handleDropNode(event, node)
}

const { contextMenuNodeId, showNodeContextMenu, selectPlaylist } = usePioneerPlaylistPaneNavigation(
  {
    runtime,
    treeNodes: originalTreeNodes,
    isBusy: () => dialogWriting.value,
    isEditable: () => isEditableSource.value,
    shouldSuppressClick
  }
)

const collapseAllHandleClick = async () => {
  if (dialogWriting.value) return
  expandedFolderIds.value = new Set()
  await nextTick()
}

const contextmenuEvent = async (event: MouseEvent) => {
  if (dialogWriting.value || localLibraryCopying.value) return
  if (!isEditableSource.value) return

  const result = await rightClickMenu({
    menuArr: [
      [
        { menuName: 'library.createPlaylist' },
        ...(usesNestedPlaylists.value ? [] : [{ menuName: 'library.createFolder' as const }])
      ]
    ],
    clickEvent: event
  })
  if (result === 'cancel') return
  if (result.menuName === 'library.createPlaylist') {
    await openCreatePlaylistDialog(0)
    return
  }
  if (result.menuName === 'library.createFolder') {
    await openCreateFolderDialog(0)
    return
  }
}

const normalizeSourceLibraryType = (value: unknown): RekordboxSourceLibraryType | '' =>
  value === 'deviceLibrary' ||
  value === 'oneLibrary' ||
  value === 'engineLibrary' ||
  value === 'masterDb'
    ? value
    : ''

const openSimilarTracksForRekordboxNodes = async (nodes: IPioneerPlaylistTreeNode[]) => {
  const sourceKind = playlistSourceKind.value
  if (!sourceKind) return
  const sourceLibraryType = normalizeSourceLibraryType(
    runtime.pioneerDeviceLibrary.selectedLibraryType
  )
  try {
    const seeds = await collectRekordboxSimilarTracksSeeds({
      nodes,
      sourceKind,
      sourceRootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
      sourceLibraryType
    })
    await openBatchSimilarTracksDialogForSeeds(seeds)
  } catch (error) {
    await confirm({
      title: t('common.error'),
      content: [
        getDialogErrorMessage(
          error,
          isDesktopSource.value ? t('rekordboxDesktop.loadTreeFailed') : t('pioneer.loadTreeFailed')
        )
      ],
      confirmShow: false
    })
  }
}

const copyPlaylistToLibrary = async (
  node: IPioneerPlaylistTreeNode,
  targetLibrary: 'FilterLibrary' | 'CuratedLibrary'
) => {
  const sourceKind = playlistSourceKind.value
  if (!sourceKind) return
  await copyPioneerNodeToLibrary({
    node,
    sourceKind,
    sourceRootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    sourceLibraryType: runtime.pioneerDeviceLibrary.selectedLibraryType || '',
    targetLibrary,
    runtime,
    runWithCopyBusy: runWithLocalLibraryCopying,
    isBusy: () => dialogWriting.value || localLibraryCopying.value
  })
}

const addPlaylistToMixtape = async (node: IPioneerPlaylistTreeNode) => {
  const sourceKind = playlistSourceKind.value
  if (!sourceKind || node.isFolder) return
  await copyPioneerPlaylistToMixtape({
    node,
    sourceKind,
    sourceRootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    sourceLibraryType: runtime.pioneerDeviceLibrary.selectedLibraryType || '',
    sourceName: title.value,
    runWithCopyBusy: runWithLocalLibraryCopying,
    isBusy: () => dialogWriting.value || localLibraryCopying.value
  })
}

const importArtistsForNode = async (node: IPioneerPlaylistTreeNode) => {
  const sourceKind = playlistSourceKind.value
  if (!sourceKind) return
  await importCuratedArtistsFromPioneerSource({
    scope: 'node',
    node,
    sourceKind,
    sourceRootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    sourceLibraryType: runtime.pioneerDeviceLibrary.selectedLibraryType || '',
    runWithBusy: runWithLocalLibraryCopying,
    isBusy: () => dialogWriting.value || localLibraryCopying.value
  })
}

const calculateSetDuration = async (node: IPioneerPlaylistTreeNode) => {
  const sourceKind = playlistSourceKind.value
  if (!sourceKind || node.isFolder) return
  await openSetDurationForRekordboxPlaylist({
    sourceKind,
    playlistId: Number(node.id) || 0,
    sourceRootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    sourceLibraryType: runtime.pioneerDeviceLibrary.selectedLibraryType || ''
  })
}

const usbPlaylistDelete = usePioneerUsbPlaylistDelete(runtime, () => isExternalSource.value)

const handleNodeContextmenu = async (event: MouseEvent, node: IPioneerPlaylistTreeNode) => {
  if (
    dialogWriting.value ||
    localLibraryCopying.value ||
    node.isHistory ||
    node.isAllTracks ||
    !isCopyableSource.value
  )
    return
  if (isExternalSource.value && !node.externalId) return
  const editable = isEditableSource.value && !node.readOnly && !node.isSmartPlaylist
  const usbDelete = usbPlaylistDelete.createRequest(node)
  const setImportSource = getPioneerPlaylistImportSource(runtime, node)
  const menuArr: IMenu[][] = [
    ...(editable && (node.isFolder || node.acceptsChildPlaylists)
      ? [
          [
            { menuName: 'library.createPlaylist' as const },
            ...(node.isFolder && !usesNestedPlaylists.value
              ? [{ menuName: 'library.createFolder' as const }]
              : [])
          ]
        ]
      : []),
    [
      { menuName: 'pioneer.copyToFilter' },
      { menuName: 'pioneer.copyToCurated' },
      ...(setImportSource ? [{ menuName: 'pioneer.importUsbPlaylistToSet' as const }] : [])
    ],
    [{ menuName: 'pioneer.importArtistsToCurated' }],
    [{ menuName: 'similarTracks.menu' }],
    ...(node.isFolder
      ? []
      : [
          [{ menuName: 'playlist.calculateSetDuration' as const }],
          [{ menuName: 'library.addToMixtapeByCopy' as const }]
        ]),
    ...(editable
      ? [
          [
            { menuName: renameMenuKey },
            ...(usbDelete
              ? []
              : [
                  { menuName: node.isFolder ? deleteFolderMenuKey : deletePlaylistMenuKey } as IMenu
                ])
          ] satisfies IMenu[]
        ]
      : []),
    ...(editable && !usbTree.enabled.value && !node.isFolder
      ? [[{ menuName: 'pioneer.cleanMissingFiles' as const }]]
      : []),
    ...(usbDelete ? [[{ menuName: 'common.delete' as const }]] : [])
  ]
  const result = await showNodeContextMenu(node.id, { menuArr, clickEvent: event })
  if (result === 'cancel') return
  switch (result.menuName) {
    case 'library.createPlaylist':
      return openCreatePlaylistDialog(node.id)
    case 'library.createFolder':
      return openCreateFolderDialog(node.id)
    case 'pioneer.copyToFilter':
      return copyPlaylistToLibrary(node, 'FilterLibrary')
    case 'pioneer.copyToCurated':
      return copyPlaylistToLibrary(node, 'CuratedLibrary')
    case 'pioneer.importUsbPlaylistToSet':
      if (setImportSource) {
        return runWithLocalLibraryCopying(() =>
          importPioneerPlaylistToSet(runtime, setImportSource)
        )
      }
      return
    case 'pioneer.importArtistsToCurated':
      return importArtistsForNode(node)
    case 'similarTracks.menu':
      return openSimilarTracksForRekordboxNodes([node])
    case 'playlist.calculateSetDuration':
      return calculateSetDuration(node)
    case 'library.addToMixtapeByCopy':
      return addPlaylistToMixtape(node)
    case renameMenuKey:
      return openRenameNodeDialog(node)
    case deleteFolderMenuKey:
    case deletePlaylistMenuKey:
      if (usbTree.enabled.value)
        return usbTree.save({ type: 'delete', id: node.id, name: node.name })
      return confirmDeleteNode(node)
    case 'pioneer.cleanMissingFiles':
      return cleanMissingFilesFromPlaylist(node)
    case 'common.delete':
      return usbPlaylistDelete.open(usbDelete, node.id)
  }
}

const { cleanMissingFilesFromPlaylist } = useCleanMissingFiles({
  isDesktopSource,
  externalSource: () =>
    isExternalSource.value && runtime.externalDjLibrary.selectedKind
      ? {
          kind: runtime.externalDjLibrary.selectedKind,
          path: runtime.externalDjLibrary.selectedSourcePath,
          sourceKey: runtime.externalDjLibrary.selectedSourceKey
        }
      : null,
  dialogWriting,
  runWithDialogWriting,
  refreshTree: refreshDesktopTree,
  showFailureDialog
})

const lastTreeSignature = ref('')
const lastExpandedSourceKey = ref('')
const buildTreeSignature = (nodes: IPioneerPlaylistTreeNode[]) =>
  nodes.map((node) => `${node.id}:${node.order}:${node.children?.length || 0}`).join('|')

const syncExpandedWhenTreeChanges = () => {
  const sourceKey = `${runtime.pioneerDeviceLibrary.selectedSourceKey}:${runtime.pioneerDeviceLibrary.selectedLibraryType}`
  const signature = `${sourceKey}::${buildTreeSignature(originalTreeNodes.value)}`
  if (signature === lastTreeSignature.value) return
  lastTreeSignature.value = signature
  if (sourceKey !== lastExpandedSourceKey.value) {
    expandedFolderIds.value = new Set()
    lastExpandedSourceKey.value = sourceKey
  } else {
    const folderIds = new Set<number>()
    const collect = (items: IPioneerPlaylistTreeNode[]) => {
      for (const node of items) {
        if (node.isFolder || node.children?.length) folderIds.add(node.id)
        if (node.children) collect(node.children)
      }
    }
    collect(originalTreeNodes.value)
    expandedFolderIds.value = new Set(
      [...expandedFolderIds.value].filter((id) => folderIds.has(id))
    )
  }
  const currentSelectedPlaylistId = Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
  if (hasUsbHistoryView.value && isPlayHistorySessionNodeId(currentSelectedPlaylistId)) return
  const selected = findNodeById(originalTreeNodes.value, currentSelectedPlaylistId)
  if (currentSelectedPlaylistId > 0 && selected && !selected.isFolder) return
  runtime.pioneerDeviceLibrary.selectedPlaylistId = 0
}

watch(
  originalTreeNodes,
  () => {
    syncExpandedWhenTreeChanges()
  },
  { immediate: true, deep: false }
)
</script>

<template>
  <div class="content" @contextmenu.stop.prevent="contextmenuEvent($event)">
    <div class="unselectable libraryTitle">
      <span class="libraryTitleText">{{ title }}</span>
      <PlaylistCollapseButton
        v-if="!showingHistory"
        :disabled="dialogWriting"
        @collapse="collapseAllHandleClick"
      />
    </div>

    <div v-if="hasUsbHistoryView" class="usbViews" role="group" :aria-label="title">
      <button type="button" :aria-pressed="!showingHistory" @click="historyOpen = false">
        {{ t('pioneer.playlists') }}
      </button>
      <button type="button" :aria-pressed="showingHistory" @click="historyOpen = true">
        {{ t('pioneer.history') }}
      </button>
    </div>

    <div class="librarySearchWrapper">
      <div class="searchRow">
        <div class="searchInputWrapper">
          <input
            ref="playlistSearchInputRef"
            v-model="sidebarSearch"
            class="searchInput"
            :placeholder="t(showingHistory ? 'pioneer.searchHistory' : 'playlist.searchPlaylists')"
            :aria-label="t(showingHistory ? 'pioneer.searchHistory' : 'playlist.searchPlaylists')"
            :disabled="dialogWriting"
          />
          <PlaylistSearchClearButton
            v-if="sidebarSearch"
            :disabled="dialogWriting"
            @clear="clearPlaylistSearch"
          />
        </div>
      </div>
    </div>

    <PioneerHistoryList
      v-if="showingHistory"
      :sessions="playHistoryNodes[0]?.children || []"
      :query="historySearch"
      :selected-id="runtime.pioneerDeviceLibrary.selectedPlaylistId"
      @select="selectPlaylist"
    />
    <div v-show="!showingHistory" class="unselectable libraryArea">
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
        style="flex: 1; min-height: 0; width: 100%"
        defer
      >
        <div
          class="libraryTreeDropSurface"
          @dragover.prevent="handleDragOverRootEnd"
          @dragenter.prevent="handleDragEnterRootEnd"
          @dragleave="handleDragLeaveRootEnd"
          @drop.prevent="handleDropRootEnd"
        >
          <template v-for="item of visibleTreeNodes" :key="`${item.id}:${item.order}`">
            <pioneerDeviceLibraryItem
              :node="item"
              :depth="0"
              :expanded-ids="expandedFolderIds"
              :filter-text="playlistSearch"
              :context-menu-node-id="contextMenuNodeId"
              :interaction-disabled="dialogWriting || usbPlaylistDrop.pending.value"
              :draggable-nodes="isEditableSource && !normalizeKeyword(playlistSearch)"
              :contextmenu-enabled="
                (isEditableSource || isCopyableSource) &&
                !localLibraryCopying &&
                !normalizeKeyword(playlistSearch)
              "
              :drag-target-node-id="
                usbPlaylistDrop.targetId.value || dragTarget?.nodeId || undefined
              "
              :drag-target-approach="
                usbPlaylistDrop.targetId.value ? 'center' : dragTarget?.approach || ''
              "
              :drag-source-id="dragSourceId || undefined"
              @toggle-folder="toggleFolder"
              @select-playlist="selectPlaylist"
              @contextmenu-node="handleNodeContextmenu"
              @dragstart-node="handleDragStartNode"
              @dragover-node="handlePlaylistDragOver"
              @dragenter-node="handlePlaylistDragOver"
              @dragleave-node="
                (event, node) => {
                  usbPlaylistDrop.targetId.value = null
                  handleDragLeaveNode(event, node)
                }
              "
              @drop-node="handlePlaylistDrop"
              @dragend-node="
                () => {
                  usbPlaylistDrop.targetId.value = null
                  handleDragEndNode()
                }
              "
            />
          </template>

          <div
            class="libraryDropSpace"
            :class="{ 'libraryDropSpace--active': dragTarget?.placement === 'root-end' }"
          >
            <span
              v-show="
                (showHint ||
                  (playlistSearch && !visibleTreeNodes.length) ||
                  runtime.pioneerDeviceLibrary.loading) &&
                runtime.layoutConfig.libraryAreaWidth !== 0
              "
              class="libraryStatusText"
            >
              <span
                v-if="runtime.pioneerDeviceLibrary.loading"
                class="libraryStatusSpinner"
                aria-hidden="true"
              ></span>
              <span>{{ statusText }}</span>
            </span>
          </div>
        </div>
      </OverlayScrollbarsComponent>
    </div>
    <DjSavedFilterEntries v-if="!showingHistory" />
    <RekordboxDesktopWritingOverlay v-if="dialogWriting" />
  </div>
</template>

<style lang="scss" scoped src="./pioneerDeviceLibraryArea.scss"></style>
