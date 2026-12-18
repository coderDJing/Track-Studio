<script setup lang="ts">
import { computed } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import listIconAsset from '@renderer/assets/listIcon.svg?asset'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { IPioneerPlaylistTreeNode } from '../../../types/globals'
import { getPlaylistNodeDisplayName } from '@renderer/composables/rekordboxDesktop/playlistNodeDisplayName'
import {
  clearTreeGhostDrag,
  hideTreeDragImage,
  resolveTreeGhostKind,
  startTreeGhostDrag,
  treeGhostDraggingUuid
} from './libraryItem/treeGhostDrag'

const listIconMaskStyle = {
  '--icon-mask': `url("${listIconAsset}")`
}

const runtime = useRuntimeStore()

const props = defineProps({
  node: {
    type: Object as () => IPioneerPlaylistTreeNode,
    required: true
  },
  depth: {
    type: Number,
    default: 0
  },
  expandedIds: {
    type: Object as () => Set<number>,
    required: true
  },
  filterText: {
    type: String,
    default: ''
  },
  interactionDisabled: {
    type: Boolean,
    default: false
  },
  draggableNodes: {
    type: Boolean,
    default: false
  },
  contextmenuEnabled: {
    type: Boolean,
    default: false
  },
  contextMenuNodeId: {
    type: Number,
    default: undefined
  },
  dragTargetNodeId: {
    type: Number,
    default: null
  },
  dragTargetApproach: {
    type: String as () => '' | 'top' | 'center' | 'bottom',
    default: ''
  },
  dragSourceId: {
    type: Number,
    default: null
  }
})

const emit = defineEmits<{
  toggleFolder: [node: IPioneerPlaylistTreeNode]
  selectPlaylist: [node: IPioneerPlaylistTreeNode]
  contextmenuNode: [event: MouseEvent, node: IPioneerPlaylistTreeNode]
  dragstartNode: [event: DragEvent, node: IPioneerPlaylistTreeNode]
  dragoverNode: [event: DragEvent, node: IPioneerPlaylistTreeNode]
  dragenterNode: [event: DragEvent, node: IPioneerPlaylistTreeNode]
  dragleaveNode: [event: DragEvent, node: IPioneerPlaylistTreeNode]
  dropNode: [event: DragEvent, node: IPioneerPlaylistTreeNode]
  dragendNode: [event: DragEvent, node: IPioneerPlaylistTreeNode]
}>()

const hasChildren = computed(
  () => Array.isArray(props.node.children) && props.node.children.length > 0
)
const isExpanded = computed(() => props.expandedIds.has(props.node.id))
const displayName = computed(() => getPlaylistNodeDisplayName(props.node))
const paddingLeft = computed(() => `${Math.max(0, props.depth) * 10}px`)
const isSelected = computed(() => runtime.pioneerDeviceLibrary.selectedPlaylistId === props.node.id)
const dragApproach = computed(() =>
  props.dragTargetNodeId === props.node.id ? props.dragTargetApproach || '' : ''
)
const isDragging = computed(() => props.dragSourceId === props.node.id)
/** 幽灵拖拽的键与主歌单树（uuid）区分，避免两棵树同时存在时互相误判。 */
const ghostDragKey = computed(() => `pioneer:${props.node.id}`)
const isGhostSlot = computed(() => treeGhostDraggingUuid.value === ghostDragKey.value)
const canDrag = computed(
  () =>
    props.draggableNodes &&
    !props.interactionDisabled &&
    !props.node.readOnly &&
    !props.node.isSmartPlaylist &&
    !!props.node.name
)

const togglePlaylistChildren = (event: MouseEvent) => {
  if (props.interactionDisabled) return
  if (!props.node.isFolder && (!props.node.acceptsChildPlaylists || !hasChildren.value)) return
  event.stopPropagation()
  emit('toggleFolder', props.node)
}

const handleClick = () => {
  if (props.interactionDisabled) return
  if (props.node.isFolder) {
    if (!isExpanded.value) {
      emit('toggleFolder', props.node)
    }
    emit('selectPlaylist', props.node)
    return
  }
  emit('selectPlaylist', props.node)
}

const focusAdjacentTreeRow = (
  currentRow: HTMLElement,
  direction: 'next' | 'prev' | 'first' | 'last'
) => {
  const treeEl = currentRow.closest('[role="tree"]')
  if (!treeEl) return
  const rows = Array.from(treeEl.querySelectorAll<HTMLElement>('.mainBody'))
  if (!rows.length) return
  const index = rows.indexOf(currentRow)
  let target: HTMLElement | undefined
  if (direction === 'first') target = rows[0]
  else if (direction === 'last') target = rows[rows.length - 1]
  else if (direction === 'next' && index >= 0) target = rows[Math.min(rows.length - 1, index + 1)]
  else if (direction === 'prev' && index >= 0) target = rows[Math.max(0, index - 1)]
  target?.focus({ preventScroll: false })
}

const focusParentTreeRow = (currentRow: HTMLElement) => {
  const currentItem = currentRow.closest('[role="treeitem"]')
  const parentItem = currentItem?.parentElement?.closest('[role="treeitem"]')
  parentItem?.querySelector<HTMLElement>(':scope > .mainBody')?.focus({ preventScroll: false })
}

const handleKeydown = (event: KeyboardEvent) => {
  if (
    props.interactionDisabled ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey
  )
    return
  const currentRow = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const expandable = props.node.isFolder || hasChildren.value
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) handleClick()
    return
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    event.stopPropagation()
    if (expandable && !isExpanded.value) emit('toggleFolder', props.node)
    else if (expandable && isExpanded.value && hasChildren.value && currentRow) {
      focusAdjacentTreeRow(currentRow, 'next')
    }
    return
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    event.stopPropagation()
    if (expandable && isExpanded.value) emit('toggleFolder', props.node)
    else if (currentRow) focusParentTreeRow(currentRow)
    return
  }
  if (event.key === 'ArrowDown' && currentRow) {
    event.preventDefault()
    event.stopPropagation()
    focusAdjacentTreeRow(currentRow, 'next')
    return
  }
  if (event.key === 'ArrowUp' && currentRow) {
    event.preventDefault()
    event.stopPropagation()
    focusAdjacentTreeRow(currentRow, 'prev')
    return
  }
  if (event.key === 'Home' && currentRow) {
    event.preventDefault()
    event.stopPropagation()
    focusAdjacentTreeRow(currentRow, 'first')
    return
  }
  if (event.key === 'End' && currentRow) {
    event.preventDefault()
    event.stopPropagation()
    focusAdjacentTreeRow(currentRow, 'last')
  }
}

const handleContextmenu = (event: MouseEvent) => {
  if (
    props.interactionDisabled ||
    !props.contextmenuEnabled ||
    (props.node.isSmartPlaylist && !props.node.canBrowseSmartPlaylist)
  )
    return
  emit('contextmenuNode', event, props.node)
}

const handleDragStart = (event: DragEvent) => {
  if (!canDrag.value) {
    event.preventDefault()
    return
  }
  const source = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  emit('dragstartNode', event, props.node)
  if (event.defaultPrevented) return
  if (event.isTrusted) hideTreeDragImage(event)
  startTreeGhostDrag(event, ghostDragKey.value, source, {
    title: getPlaylistNodeDisplayName(props.node),
    kind: resolveTreeGhostKind(undefined, props.node.isFolder)
  })
}

const handleDragEnd = (event: DragEvent) => {
  clearTreeGhostDrag()
  emit('dragendNode', event, props.node)
}

const handleChildContextmenu = (event: MouseEvent, node: IPioneerPlaylistTreeNode) => {
  emit('contextmenuNode', event, node)
}

const handleChildDragStart = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  emit('dragstartNode', event, node)
}

const handleChildDragOver = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  emit('dragoverNode', event, node)
}

const handleChildDragEnter = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  emit('dragenterNode', event, node)
}

const handleChildDragLeave = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  emit('dragleaveNode', event, node)
}

const handleChildDrop = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  emit('dropNode', event, node)
}

const handleChildDragEnd = (event: DragEvent, node: IPioneerPlaylistTreeNode) => {
  emit('dragendNode', event, node)
}
</script>

<template>
  <div
    class="pioneer-tree-item"
    role="treeitem"
    :aria-level="depth + 1"
    :aria-selected="isSelected"
    :aria-expanded="node.isFolder || hasChildren ? isExpanded : undefined"
  >
    <div
      class="mainBody"
      tabindex="0"
      style="display: flex; box-sizing: border-box"
      :style="{ paddingLeft, '--tree-drag-indent': paddingLeft }"
      :class="{
        selectedDir: isSelected,
        rightClickBorder: contextMenuNodeId === node.id,
        borderTop: dragApproach === 'top',
        borderBottom: dragApproach === 'bottom',
        borderCenter: dragApproach === 'center',
        dragging: isDragging,
        'is-ghost-slot': isGhostSlot,
        disabled: interactionDisabled
      }"
      :draggable="canDrag"
      @click.stop="handleClick"
      @keydown="handleKeydown"
      @contextmenu.stop.prevent="handleContextmenu"
      @dragstart.stop="handleDragStart"
      @dragover.stop.prevent="emit('dragoverNode', $event, node)"
      @dragenter.stop.prevent="emit('dragenterNode', $event, node)"
      @dragleave.stop="emit('dragleaveNode', $event, node)"
      @drop.stop.prevent="emit('dropNode', $event, node)"
      @dragend.stop="handleDragEnd"
    >
      <div class="prefixIcon" @click="togglePlaylistChildren">
        <svg
          v-if="(node.isFolder || hasChildren) && !isExpanded"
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
          v-else-if="node.isFolder || hasChildren"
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
        <span v-else class="library-list-icon" :style="listIconMaskStyle"></span>
      </div>
      <div style="height: 23px; width: calc(100% - 20px)">
        <div class="nameRow">
          <bubbleBoxTrigger class="nameText" :title="displayName" :only-when-overflow="true">
            {{ displayName }}
          </bubbleBoxTrigger>
        </div>
      </div>
    </div>

    <div v-if="isExpanded && hasChildren" role="group" style="width: 100%; box-sizing: border-box">
      <template v-for="child of node.children" :key="`${child.id}:${child.order}`">
        <pioneerDeviceLibraryItem
          :node="child"
          :depth="depth + 1"
          :expanded-ids="expandedIds"
          :filter-text="filterText"
          :interaction-disabled="interactionDisabled"
          :draggable-nodes="draggableNodes"
          :contextmenu-enabled="contextmenuEnabled"
          :context-menu-node-id="contextMenuNodeId"
          :drag-target-node-id="dragTargetNodeId"
          :drag-target-approach="dragTargetApproach"
          :drag-source-id="dragSourceId"
          @toggle-folder="emit('toggleFolder', $event)"
          @select-playlist="emit('selectPlaylist', $event)"
          @contextmenu-node="handleChildContextmenu"
          @dragstart-node="handleChildDragStart"
          @dragover-node="handleChildDragOver"
          @dragenter-node="handleChildDragEnter"
          @dragleave-node="handleChildDragLeave"
          @drop-node="handleChildDrop"
          @dragend-node="handleChildDragEnd"
        />
      </template>
    </div>
  </div>
</template>

<style scoped lang="scss">
@use '../pages/modules/songsArea/ghostDragCard';
@use '../styles/treeDropFeedback';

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

.nameRow {
  line-height: 23px;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 8px;
  position: relative;
}

.nameText {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.selectedDir {
  background-color: var(--hover);

  &:hover {
    background-color: var(--hover) !important;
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

.disabled {
  pointer-events: none;
  opacity: 0.7;
}

.rightClickBorder {
  box-shadow: inset 0 0 0 1px var(--accent);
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
