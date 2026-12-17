import { getCurrentScope, onScopeDispose, ref } from 'vue'
import type { IPioneerPlaylistTreeNode } from '../../../../types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { ensureRekordboxDesktopWriteAvailable } from '@renderer/utils/rekordboxDesktopWriteAvailability'
import { clearRekordboxSourceCachesByKind } from '@renderer/utils/rekordboxLibraryCache'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import type { RekordboxDesktopMovePlaylistResponse } from '@shared/rekordboxDesktopPlaylist'
import {
  calculateDragApproach,
  cloneTreeNodes,
  findNodeById,
  isDescendantNode,
  isMovableTreeNode,
  isWritablePlaylistNode,
  moveTreeNode,
  moveTreeNodeToRootEnd,
  type MoveTreeNodeResult,
  type TreeDragApproach
} from './useRekordboxTreeUtils'

type ShowFailureFn = (message: string, logPath?: string) => Promise<void>
type LoadTreeFn = (preferredPlaylistId?: number) => Promise<void>
type RunWritingFn = <T>(task: () => Promise<T>) => Promise<T>

export function useRekordboxTreeDrag(
  rawTreeNodes: { value: IPioneerPlaylistTreeNode[] },
  dialogWriting: { value: boolean },
  selectedArea: { value: 'recent' | 'tree' | '' },
  searchKeyword: { value: string },
  showFailureDialog: ShowFailureFn,
  loadTree: LoadTreeFn,
  runWithDialogWriting: RunWritingFn
) {
  const runtime = useRuntimeStore()
  const dragSourceId = ref<number | null>(null)
  const dragTarget = ref<{
    nodeId: number | null
    approach: '' | TreeDragApproach
    placement?: 'node' | 'root-end'
  } | null>(null)

  const resetDragState = () => {
    dragSourceId.value = null
    dragTarget.value = null
  }

  const handleGlobalDragReset = () => {
    if (dragSourceId.value !== null || dragTarget.value !== null) {
      resetDragState()
    }
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('dragend', handleGlobalDragReset)
    window.addEventListener('drop', handleGlobalDragReset)
    window.addEventListener('blur', handleGlobalDragReset)
    if (getCurrentScope()) {
      onScopeDispose(() => {
        window.removeEventListener('dragend', handleGlobalDragReset)
        window.removeEventListener('drop', handleGlobalDragReset)
        window.removeEventListener('blur', handleGlobalDragReset)
      })
    }
  }

  const handleDragStartNode = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    if (dialogWriting.value || !isMovableTreeNode(node) || searchKeyword.value) {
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
    if (dialogWriting.value) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
      dragTarget.value = null
      return
    }
    if (!event.dataTransfer || dragSourceId.value === null) return
    if (!isMovableTreeNode(node) || searchKeyword.value) {
      event.dataTransfer.dropEffect = 'none'
      dragTarget.value = null
      return
    }
    if (node.id === dragSourceId.value) {
      event.dataTransfer.dropEffect = 'none'
      dragTarget.value = null
      return
    }
    if (isDescendantNode(rawTreeNodes.value, dragSourceId.value, node.id)) {
      event.dataTransfer.dropEffect = 'none'
      dragTarget.value = null
      return
    }
    const row = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    const rect = row?.getBoundingClientRect()
    const offsetY = rect ? event.clientY - rect.top : event.offsetY
    const approach = calculateDragApproach(offsetY, node.isFolder, rect?.height || 23)
    if (approach === 'center' && !node.isFolder) {
      event.dataTransfer.dropEffect = 'none'
      dragTarget.value = null
      return
    }
    event.dataTransfer.dropEffect = 'move'
    dragTarget.value = {
      nodeId: node.id,
      approach,
      placement: 'node'
    }
  }

  const updateRootEndDragTarget = (event: DragEvent) => {
    if (dialogWriting.value) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
      dragTarget.value = null
      return
    }
    if (!event.dataTransfer || dragSourceId.value === null) return
    const sourceNode = findNodeById(rawTreeNodes.value, dragSourceId.value)
    if (!isMovableTreeNode(sourceNode) || searchKeyword.value) {
      event.dataTransfer.dropEffect = 'none'
      dragTarget.value = null
      return
    }
    event.dataTransfer.dropEffect = 'move'
    dragTarget.value = {
      nodeId: null,
      approach: 'bottom',
      placement: 'root-end'
    }
  }

  const persistMovedTree = async (sourceId: number, moved: MoveTreeNodeResult) => {
    const previousTree = cloneTreeNodes(rawTreeNodes.value)
    const previousSelectedArea = selectedArea.value
    const previousSelectedUUID = runtime.dialogSelectedSongListUUID
    const sourceNode = findNodeById(previousTree, sourceId)
    const shouldSelectMovedNode = isWritablePlaylistNode(sourceNode)
    const preferredPlaylistId = shouldSelectMovedNode ? sourceId : Number(previousSelectedUUID) || 0

    rawTreeNodes.value = moved.nodes
    if (shouldSelectMovedNode) {
      selectedArea.value = 'tree'
      runtime.dialogSelectedSongListUUID = String(sourceId)
    }

    const restorePreviousState = () => {
      rawTreeNodes.value = previousTree
      selectedArea.value = previousSelectedArea
      runtime.dialogSelectedSongListUUID = previousSelectedUUID
    }

    await runWithDialogWriting(async () => {
      try {
        if (!(await ensureRekordboxDesktopWriteAvailable('move'))) {
          restorePreviousState()
          return
        }

        const response = (await window.electron.ipcRenderer.invoke(
          buildRekordboxSourceChannel('desktop', 'move-playlist'),
          {
            playlistId: moved.playlistId,
            parentId: moved.parentId,
            seq: moved.seq
          }
        )) as RekordboxDesktopMovePlaylistResponse

        if (!response?.ok) {
          restorePreviousState()
          await showFailureDialog(response?.summary?.errorMessage || '', response?.summary?.logPath)
          return
        }

        clearRekordboxSourceCachesByKind('desktop')
        await loadTree(preferredPlaylistId || undefined)
      } catch (error) {
        restorePreviousState()
        await showFailureDialog(error instanceof Error ? error.message : String(error || ''))
      }
    })
  }

  const handleDragOverNode = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    updateDragTarget(event, node)
  }

  const handleDragEnterNode = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    updateDragTarget(event, node)
  }

  const handleDragLeaveNode = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    if (dialogWriting.value) return
    if (
      event.currentTarget instanceof HTMLElement &&
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return
    }
    if (dragTarget.value?.nodeId === node.id) {
      dragTarget.value = null
    }
  }

  const handleDragEndNode = () => {
    resetDragState()
  }

  const handleDragOverRootEnd = (event: DragEvent) => {
    updateRootEndDragTarget(event)
  }

  const handleDragEnterRootEnd = (event: DragEvent) => {
    updateRootEndDragTarget(event)
  }

  const handleDragLeaveRootEnd = (event?: DragEvent) => {
    if (dialogWriting.value) return
    if (
      event &&
      event.currentTarget instanceof HTMLElement &&
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return
    }
    if (dragTarget.value?.placement === 'root-end') {
      dragTarget.value = null
    }
  }

  const handleDropNode = async (_event: DragEvent, node: IPioneerPlaylistTreeNode) => {
    if (dialogWriting.value) {
      resetDragState()
      return
    }
    if (dragSourceId.value === null || !dragTarget.value) {
      resetDragState()
      return
    }
    const sourceId = dragSourceId.value
    const targetState = { ...dragTarget.value }
    resetDragState()
    if (
      targetState.placement !== 'node' ||
      targetState.nodeId !== node.id ||
      !targetState.approach
    ) {
      return
    }

    const moved = moveTreeNode(rawTreeNodes.value, sourceId, node.id, targetState.approach)
    if (!moved) return

    await persistMovedTree(sourceId, moved)
  }

  const handleDropRootEnd = async () => {
    if (dialogWriting.value) {
      resetDragState()
      return
    }
    if (dragSourceId.value === null || dragTarget.value?.placement !== 'root-end') {
      resetDragState()
      return
    }

    const sourceId = dragSourceId.value
    resetDragState()

    const moved = moveTreeNodeToRootEnd(rawTreeNodes.value, sourceId)
    if (!moved) return

    await persistMovedTree(sourceId, moved)
  }

  return {
    dragSourceId,
    dragTarget,
    resetDragState,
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
  }
}
