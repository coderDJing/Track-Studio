<script setup lang="ts">
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import utils from '@renderer/utils/utils'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { isExternalLibraryKind, isSeratoV4SourcePath } from '@shared/externalLibrary'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import {
  calculateDragApproach,
  cloneTreeNodes,
  collectFolderIds,
  countNodeDescendants,
  expandPathToNode,
  filterTreeNodes,
  findNodeById,
  flattenPlayableNodes,
  isDescendantNode,
  isMovableTreeNode,
  moveTreeNode,
  moveTreeNodeToRootEnd,
  normalizeKeyword,
  sanitizeNodeName,
  type MoveTreeNodeResult,
  type TreeDragApproach
} from '@renderer/composables/rekordboxDesktop/useRekordboxTreeUtils'
import openRekordboxDesktopCreateNodeDialog from './rekordboxDesktopCreateNodeDialog'
import rightClickMenu from './rightClickMenu'
import confirmDialog from './confirmDialog'
import RekordboxDesktopTargetTreeItem from './rekordboxDesktopTargetTreeItem.vue'
import type {
  ExternalLibraryKind,
  ExternalLibraryMutationResponse,
  ExternalLibraryPlaylistWriteTarget
} from '@shared/externalLibrary'
import type { IPioneerPlaylistTreeNode } from '../../../types/globals'
import { t, externalLibraryTextKey } from '@renderer/utils/translate'
import './rekordboxDesktopTargetDialog.scss'

const props = defineProps<{
  kind: ExternalLibraryKind
  sourcePath: string
  dialogTitle: string
  defaultPlaylistName: string
  trackCount?: number
  confirmCallback: (payload: { target: ExternalLibraryPlaylistWriteTarget }) => void
  cancelCallback: () => void
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()
const nodes = ref<IPioneerPlaylistTreeNode[]>([])
const search = ref('')
const dialogRef = useTemplateRef<HTMLElement>('dialogRef')
const searchInputRef = useTemplateRef<HTMLInputElement>('searchInputRef')
const scope = uuidV4()
useSearchFocusTarget({
  getInput: () => searchInputRef.value,
  scope,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})
const selectedId = ref('')
const treeState = ref<'loading' | 'ready' | 'failed'>('loading')
const errorMessage = ref('')
const phase = ref<'ready' | 'writing' | 'closing'>('ready')
const interactionLocked = computed(() => phase.value !== 'ready' || treeState.value !== 'ready')
const expandedIds = ref(new Set<number>())
const dragSourceId = ref<number | null>(null)
const dragTarget = ref<{
  nodeId: number | null
  approach: '' | TreeDragApproach
  placement?: 'node' | 'root-end'
} | null>(null)
const visibleNodes = computed(() => filterTreeNodes(nodes.value, search.value))
const playlists = computed(() => flattenPlayableNodes(nodes.value))
const keyword = computed(() => normalizeKeyword(search.value))
const searchExpandedIds = ref(new Set<number>())
watch(visibleNodes, (filtered) => {
  if (keyword.value) searchExpandedIds.value = new Set(collectFolderIds(filtered))
})
const renderedExpandedIds = computed(() =>
  keyword.value ? searchExpandedIds.value : expandedIds.value
)
const selectablePlaylists = computed(() =>
  flattenPlayableNodes(visibleNodes.value, renderedExpandedIds.value)
)
const matchingPlaylists = computed(() =>
  selectablePlaylists.value.filter(
    (node) => node.externalId && normalizeKeyword(node.name).includes(keyword.value)
  )
)
const exactMatch = computed(() =>
  playlists.value.some((node) => normalizeKeyword(node.name) === keyword.value)
)
const selectedNode = computed(() =>
  selectablePlaylists.value.find((node) => node.externalId && String(node.id) === selectedId.value)
)
watch([matchingPlaylists, keyword], ([matches, query], [, previousQuery]) => {
  if (!query) return
  const current = matches.find((node) => String(node.id) === selectedId.value)
  if (query === previousQuery && current) return
  const next =
    matches.find((node) => normalizeKeyword(node.name) === query) ?? current ?? matches[0]
  selectedId.value = next ? String(next.id) : ''
})

const showFailure = (message: string) => {
  errorMessage.value = message
}

const isEditable = computed(() => isExternalLibraryKind(props.kind))
const sourceText = (key: string, values?: Record<string, unknown>) =>
  t(externalLibraryTextKey(props.kind, key), values)

const mutate = async (payload: Record<string, unknown>) =>
  (await window.electron.ipcRenderer.invoke('external-library:mutate', {
    kind: props.kind,
    path: props.sourcePath,
    ...payload
  })) as ExternalLibraryMutationResponse

const withWriteLock = async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
  if (interactionLocked.value) return undefined
  phase.value = 'writing'
  errorMessage.value = ''
  try {
    return await task()
  } finally {
    phase.value = 'ready'
  }
}

const runMutation = async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await withWriteLock(task)
  } catch (error) {
    showFailure(error instanceof Error ? error.message : String(error))
    return undefined
  }
}

const revealSelectedPlaylist = () => {
  if (!selectedId.value || keyword.value) return
  if (!expandPathToNode(nodes.value, Number(selectedId.value), expandedIds.value)) return
  nextTick(() =>
    dialogRef.value?.querySelector('.selectedDir')?.scrollIntoView({ block: 'nearest' })
  )
}

watch(keyword, (value, previous) => {
  if (!value && previous) revealSelectedPlaylist()
})

type TargetSelection = { id?: string; externalId?: string }
let requestedSelection: TargetSelection = {}

const loadTree = async (target: TargetSelection = requestedSelection) => {
  requestedSelection = target
  treeState.value = 'loading'
  errorMessage.value = ''
  try {
    const result = (await window.electron.ipcRenderer.invoke('external-library:load-tree', {
      kind: props.kind,
      path: props.sourcePath
    })) as { treeNodes?: IPioneerPlaylistTreeNode[] }
    if (!Array.isArray(result?.treeNodes)) throw new Error(t('library.externalTreeReadFailed'))
    nodes.value = result.treeNodes
    const next =
      target.id === undefined && target.externalId === undefined
        ? playlists.value.find((node) => node.externalId)
        : (playlists.value.find(
            (node) => target.externalId && node.externalId === target.externalId
          ) ?? playlists.value.find((node) => node.externalId && String(node.id) === target.id))
    selectedId.value = next ? String(next.id) : ''
    treeState.value = 'ready'
    revealSelectedPlaylist()
  } catch (error) {
    nodes.value = []
    selectedId.value = ''
    treeState.value = 'failed'
    showFailure(error instanceof Error ? error.message : String(error))
  }
}

const createPlaylist = async () => {
  const name = String(search.value || props.defaultPlaylistName || '').trim()
  if (!name || interactionLocked.value || !isEditable.value) return
  await runMutation(async () => {
    const response = await mutate({ operation: 'create-playlist', name })
    if (!response?.ok) {
      showFailure(response?.summary?.errorMessage || t('library.externalPlaylistCreateFailed'))
      return
    }
    search.value = ''
    await loadTree({
      id: String(response.summary.playlistId || ''),
      externalId: response.summary.externalId
    })
  })
}

const createNode = async (
  operation: 'create-playlist' | 'create-folder',
  name: string,
  parentId = 0
) => {
  if (!isEditable.value || interactionLocked.value) return false
  const parent = parentId > 0 ? findNodeById(nodes.value, parentId) : null
  const result = await withWriteLock(async () => {
    const response = await mutate({
      operation,
      parentExternalId: parent?.externalId,
      name
    })
    if (!response.ok) {
      throw new Error(response.summary.errorMessage || t('library.externalPlaylistOperationFailed'))
    }
    if (operation === 'create-playlist') {
      search.value = ''
      await loadTree({
        id: String(response.summary.playlistId || ''),
        externalId: response.summary.externalId
      })
    } else {
      await loadTree({ id: selectedId.value })
    }
    if (parentId > 0) expandedIds.value = new Set(expandedIds.value).add(parentId)
    if (operation === 'create-folder' && response.summary.playlistId) {
      expandedIds.value = new Set(expandedIds.value).add(response.summary.playlistId)
    }
    return true
  })
  return result === true
}

const renameNode = async (node: IPioneerPlaylistTreeNode, nextName: string) => {
  if (!isEditable.value || interactionLocked.value || !node.externalId) return false
  const name = sanitizeNodeName(nextName)
  if (!name || name === sanitizeNodeName(node.name)) return true
  const result = await withWriteLock(async () => {
    const response = await mutate({ operation: 'rename', externalId: node.externalId, name })
    if (!response.ok) {
      throw new Error(response.summary.errorMessage || t('library.externalPlaylistRenameFailed'))
    }
    await loadTree(
      node.isFolder
        ? { id: selectedId.value }
        : { id: String(response.summary.playlistId || ''), externalId: response.summary.externalId }
    )
    return true
  })
  return result === true
}

const deleteNode = async (node: IPioneerPlaylistTreeNode) => {
  if (!isEditable.value || interactionLocked.value || !node.externalId) return false
  const result = await runMutation(async () => {
    const response = await mutate({ operation: 'delete', externalId: node.externalId })
    if (!response.ok) {
      showFailure(response.summary.errorMessage || t('library.externalPlaylistDeleteFailed'))
      return false
    }
    await loadTree({ id: selectedId.value })
    return true
  })
  return result === true
}

const openCreatePlaylistDialog = async (parentId = 0, defaultValue = '') => {
  if (!isEditable.value || interactionLocked.value) return
  await openRekordboxDesktopCreateNodeDialog({
    dialogTitle: sourceText('library.createSeratoPlaylistDialogTitle'),
    placeholder: sourceText('library.seratoPlaylistNamePlaceholder'),
    defaultValue,
    confirmText: t('common.create'),
    confirmCallback: async (value) => await createNode('create-playlist', value, parentId)
  })
}

const openCreateFolderDialog = async (parentId = 0) => {
  if (!isEditable.value || interactionLocked.value) return
  await openRekordboxDesktopCreateNodeDialog({
    dialogTitle: sourceText('library.createSeratoFolderTitle'),
    placeholder: sourceText('library.seratoFolderNamePlaceholder'),
    confirmText: t('common.create'),
    confirmCallback: async (value) => await createNode('create-folder', value, parentId)
  })
}

const openRenameDialog = async (node: IPioneerPlaylistTreeNode) => {
  if (!isEditable.value || interactionLocked.value) return
  await openRekordboxDesktopCreateNodeDialog({
    dialogTitle: node.isFolder
      ? sourceText('library.renameSeratoFolderTitle')
      : sourceText('library.renameSeratoPlaylistTitle'),
    placeholder: node.isFolder
      ? sourceText('library.seratoFolderNamePlaceholder')
      : sourceText('library.seratoPlaylistNamePlaceholder'),
    defaultValue: node.name,
    confirmText: t('common.rename'),
    confirmCallback: async (value) => await renameNode(node, value)
  })
}

const confirmDeleteNode = async (node: IPioneerPlaylistTreeNode) => {
  if (!isEditable.value || interactionLocked.value) return
  const lines = node.isFolder
    ? (() => {
        const descendants = countNodeDescendants(node)
        const content = [
          sourceText('library.deleteSeratoFolderConfirmLine1', { name: node.name }),
          sourceText('library.deleteSeratoFolderConfirmLine2')
        ]
        if (descendants.folderCount || descendants.playlistCount) {
          content.push(sourceText('library.deleteSeratoFolderDescendants', descendants))
        }
        return content
      })()
    : [
        sourceText('library.deleteSeratoPlaylistConfirmLine1', { name: node.name }),
        sourceText('library.deleteSeratoPlaylistConfirmLine2')
      ]
  const result = await confirmDialog({
    confirmText: t(
      node.isFolder ? 'rekordboxDesktop.deleteFolderAction' : 'playlist.deletePlaylist'
    ),
    title: node.isFolder
      ? sourceText('library.deleteSeratoFolderTitle')
      : sourceText('library.deleteSeratoPlaylistTitle'),
    content: lines,
    innerWidth: 620,
    innerHeight: 0,
    textAlign: 'left'
  })
  if (result === 'confirm') await deleteNode(node)
}

const openRootContextMenu = async (event: MouseEvent) => {
  if (!isEditable.value || interactionLocked.value) return
  const result = await rightClickMenu({
    menuArr: [
      [
        { menuName: 'library.createPlaylist' },
        ...(props.kind === 'engineDj' ||
        (props.kind === 'serato' && isSeratoV4SourcePath(props.sourcePath))
          ? []
          : [{ menuName: 'library.createFolder' }])
      ]
    ],
    clickEvent: event
  })
  if (result === 'cancel') return
  if (result.menuName === 'library.createPlaylist') await openCreatePlaylistDialog()
  else if (result.menuName === 'library.createFolder') await openCreateFolderDialog()
}

const openNodeContextMenu = async (event: MouseEvent, node: IPioneerPlaylistTreeNode) => {
  if (
    !isEditable.value ||
    interactionLocked.value ||
    node.readOnly ||
    node.isSmartPlaylist ||
    !node.externalId
  )
    return
  const menuArr = node.isFolder
    ? [
        [
          { menuName: 'library.createPlaylist' },
          ...(props.kind === 'engineDj' ||
          (props.kind === 'serato' && isSeratoV4SourcePath(props.sourcePath))
            ? []
            : [{ menuName: 'library.createFolder' }])
        ],
        [{ menuName: 'common.rename' }, { menuName: 'rekordboxDesktop.deleteFolderAction' }]
      ]
    : [
        ...(node.acceptsChildPlaylists ? [[{ menuName: 'library.createPlaylist' }]] : []),
        [{ menuName: 'common.rename' }, { menuName: 'playlist.deletePlaylist' }]
      ]
  const result = await rightClickMenu({ menuArr, clickEvent: event })
  if (result === 'cancel') return
  if (result.menuName === 'library.createPlaylist') await openCreatePlaylistDialog(node.id)
  else if (result.menuName === 'library.createFolder') await openCreateFolderDialog(node.id)
  else if (result.menuName === 'common.rename') await openRenameDialog(node)
  else await confirmDeleteNode(node)
}

const resetDragState = () => {
  dragSourceId.value = null
  dragTarget.value = null
}

const rejectDrop = (event: DragEvent) => {
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
  dragTarget.value = null
}

const handleDragStartNode = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  if (
    !isEditable.value ||
    interactionLocked.value ||
    normalizeKeyword(search.value) ||
    !node.externalId ||
    !isMovableTreeNode(node)
  ) {
    event.preventDefault()
    return
  }
  dragSourceId.value = node.id
  dragTarget.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(node.id))
  }
}

const updateDragTarget = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  if (
    !isEditable.value ||
    interactionLocked.value ||
    normalizeKeyword(search.value) ||
    dragSourceId.value === null ||
    !node.externalId ||
    !isMovableTreeNode(node) ||
    node.id === dragSourceId.value ||
    isDescendantNode(nodes.value, dragSourceId.value, node.id)
  ) {
    rejectDrop(event)
    return
  }
  const approach = calculateDragApproach(
    event.offsetY,
    node.isFolder || !!node.acceptsChildPlaylists
  )
  if (approach === 'center' && !node.isFolder && !node.acceptsChildPlaylists) {
    rejectDrop(event)
    return
  }
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragTarget.value = { nodeId: node.id, approach, placement: 'node' }
}

const persistMove = async (moved: MoveTreeNodeResult) => {
  const previousTree = cloneTreeNodes(nodes.value)
  nodes.value = moved.nodes
  const result = await runMutation(async () => {
    const movedNode = findNodeById(moved.nodes, moved.playlistId)
    const parentNode = moved.parentId > 0 ? findNodeById(moved.nodes, moved.parentId) : null
    const response = await mutate({
      operation: 'move',
      externalId: movedNode?.externalId,
      parentExternalId: parentNode?.externalId,
      name: movedNode?.name,
      seq: moved.seq
    })
    if (!response.ok) {
      showFailure(response.summary.errorMessage || t('library.externalPlaylistMoveFailed'))
      return false
    }
    await loadTree({ id: movedNode?.isFolder ? selectedId.value : String(moved.playlistId) })
    return true
  })
  if (result !== true) nodes.value = previousTree
}

const handleDragOverNode = (event: DragEvent, node: IPioneerPlaylistTreeNode) =>
  updateDragTarget(event, node)
const handleDragEnterNode = (event: DragEvent, node: IPioneerPlaylistTreeNode) =>
  updateDragTarget(event, node)
const handleDragLeaveNode = (_event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  if (!interactionLocked.value && dragTarget.value?.nodeId === node.id) dragTarget.value = null
}
const handleDragEndNode = () => resetDragState()

const handleDropNode = async (_event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  const sourceId = dragSourceId.value
  const approach = dragTarget.value?.approach
  resetDragState()
  if (!isEditable.value || interactionLocked.value || sourceId === null || !approach) return
  const moved = moveTreeNode(nodes.value, sourceId, node.id, approach)
  if (moved) await persistMove(moved)
}

const updateRootDropTarget = (event: DragEvent) => {
  const source = dragSourceId.value === null ? null : findNodeById(nodes.value, dragSourceId.value)
  if (
    !isEditable.value ||
    interactionLocked.value ||
    normalizeKeyword(search.value) ||
    !isMovableTreeNode(source)
  ) {
    rejectDrop(event)
    return
  }
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragTarget.value = { nodeId: null, approach: 'bottom', placement: 'root-end' }
}

const handleDragLeaveRootEnd = () => {
  if (!interactionLocked.value && dragTarget.value?.placement === 'root-end')
    dragTarget.value = null
}

const handleDropRootEnd = async () => {
  const sourceId = dragSourceId.value
  const isRootDrop = dragTarget.value?.placement === 'root-end'
  resetDragState()
  if (!isEditable.value || interactionLocked.value || sourceId === null || !isRootDrop) return
  const moved = moveTreeNodeToRootEnd(nodes.value, sourceId)
  if (moved) await persistMove(moved)
}

const toggleFolder = (node: IPioneerPlaylistTreeNode) => {
  const expansion = keyword.value ? searchExpandedIds : expandedIds
  const next = new Set(expansion.value)
  if (next.has(node.id)) next.delete(node.id)
  else next.add(node.id)
  expansion.value = next
}

const selectPlaylist = (node: IPioneerPlaylistTreeNode) => {
  if (!node.readOnly && !node.isFolder && !node.isSmartPlaylist && node.externalId)
    selectedId.value = String(node.id)
}

const confirmPlaylist = (node: IPioneerPlaylistTreeNode) => {
  selectPlaylist(node)
  if (selectedNode.value?.id === node.id) confirm()
}

const confirm = () => {
  const node = selectedNode.value
  if (interactionLocked.value || !node?.externalId) return
  const target: ExternalLibraryPlaylistWriteTarget = {
    mode: 'append',
    externalId: node.externalId,
    playlistName: node.name
  }
  phase.value = 'closing'
  closeWithAnimation(() => props.confirmCallback({ target }))
}

const cancel = () => {
  if (phase.value !== 'ready') return
  phase.value = 'closing'
  closeWithAnimation(props.cancelCallback)
}

const handleKeydown = (event: KeyboardEvent) => {
  if (
    hotkeys.getScope() !== scope ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229
  )
    return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat || (interactionLocked.value && event.key === 'Enter')) return
  if (event.key === 'Escape') cancel()
  else if (keyword.value && !visibleNodes.value.length) void createPlaylist()
  else confirm()
}

onMounted(() => {
  hotkeys('Enter,Esc', scope, handleKeydown)
  utils.setHotkeysScpoe(scope)
  void loadTree()
})
onUnmounted(() => utils.delHotkeysScope(scope))
</script>

<template>
  <div
    ref="dialogRef"
    class="dialog unselectable rekordboxDesktopTargetDialog"
    :class="{ 'dialog-visible': dialogVisible }"
  >
    <div class="content inner" @contextmenu.stop.prevent="openRootContextMenu">
      <div class="unselectable libraryTitle dialog-title dialog-header">
        <div class="collapseButtonPlaceholder"></div>
        <span>{{ props.dialogTitle }}</span>
        <div class="collapseButtonPlaceholder"></div>
      </div>
      <div class="dialog-body">
        <div class="librarySearchWrapper">
          <div class="searchRow">
            <input
              ref="searchInputRef"
              v-model="search"
              class="searchInput"
              :disabled="phase !== 'ready'"
              :placeholder="props.defaultPlaylistName"
              @keydown.enter="handleKeydown"
              @keydown.esc="handleKeydown"
            />
            <div
              v-if="isEditable && !interactionLocked && search.trim() && !exactMatch"
              class="createNowBtn"
              @click="createPlaylist"
            >
              {{ t('library.externalWritePlaylistCreate') }}
            </div>
          </div>
        </div>
        <div class="unselectable libraryArea">
          <OverlayScrollbarsComponent
            :options="{ scrollbars: { autoHide: 'leave' as const } }"
            element="div"
            style="height: 100%; width: 100%"
            defer
          >
            <div class="sectionStack">
              <div class="sectionCard sectionCard--all">
                <div class="sectionHeader">
                  <div class="sectionTitle">
                    <span class="sectionAccent sectionAccent--all"></span
                    ><span>{{ sourceText('library.externalWriteSeratoSection') }}</span>
                  </div>
                </div>
                <div
                  class="sectionBody sectionBody--allDrop"
                  @dragover.prevent="updateRootDropTarget"
                  @dragenter.prevent="updateRootDropTarget"
                  @dragleave="handleDragLeaveRootEnd"
                  @drop.prevent="handleDropRootEnd"
                >
                  <template v-for="item of visibleNodes" :key="String(item.id)">
                    <RekordboxDesktopTargetTreeItem
                      :node="item"
                      :expanded-ids="renderedExpandedIds"
                      :selected-playlist-id="Number(selectedId) || 0"
                      :interaction-disabled="interactionLocked"
                      :drag-target-node-id="dragTarget?.nodeId || null"
                      :drag-target-approach="dragTarget?.approach || ''"
                      :drag-source-id="dragSourceId"
                      @toggle-folder="toggleFolder"
                      @select-playlist="selectPlaylist"
                      @dbl-click-song-list="confirmPlaylist"
                      @contextmenu-node="openNodeContextMenu"
                      @dragstart-node="handleDragStartNode"
                      @dragover-node="handleDragOverNode"
                      @dragenter-node="handleDragEnterNode"
                      @dragleave-node="handleDragLeaveNode"
                      @drop-node="handleDropNode"
                      @dragend-node="handleDragEndNode"
                    />
                  </template>
                  <div
                    v-if="treeState !== 'ready' || errorMessage || !visibleNodes.length"
                    class="libraryEmptyHint"
                  >
                    <span v-if="treeState === 'loading'">{{
                      t('library.externalWritePlaylistLoading')
                    }}</span
                    ><span v-else-if="errorMessage">{{ errorMessage }}</span
                    ><span v-else>{{ t('library.externalWritePlaylistEmpty') }}</span>
                    <button
                      v-if="treeState === 'failed'"
                      type="button"
                      class="button"
                      @keydown.enter.stop.prevent="loadTree()"
                      @click="loadTree()"
                    >
                      {{ t('common.retry') }}
                    </button>
                  </div>
                  <div
                    v-if="treeState === 'ready' && visibleNodes.length > 0"
                    class="libraryDropSpace"
                    :class="{ 'libraryDropSpace--active': dragTarget?.placement === 'root-end' }"
                  ></div>
                </div>
              </div>
            </div>
          </OverlayScrollbarsComponent>
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('library.externalWriteConfirm')"
        action-shortcut="Enter"
        :action-disabled="interactionLocked || !selectedNode"
        :cancel-disabled="phase !== 'ready'"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>
