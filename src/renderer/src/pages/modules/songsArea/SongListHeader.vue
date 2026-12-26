<script setup lang="ts">
import { ref, computed, PropType, watch, onMounted, onBeforeUnmount } from 'vue'
import { ISongsAreaColumn } from '../../../../../types/globals' // Corrected path
import filterIconAsset from '@renderer/assets/filterIcon.svg?asset'
import { UseDraggableOptions, vDraggable } from 'vue-draggable-plus'
import { MIN_WIDTH_BY_KEY } from './minWidth'
import filterDialog from '@renderer/components/filterDialog.vue'
import KeyFilterDialog from '@renderer/components/KeyFilterDialog.vue'
import { parseSelectedKeyFilter } from '@shared/keyDisplay'
import { useRuntimeStore } from '@renderer/stores/runtime'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import SongListColumnTitle from './SongListColumnTitle.vue'
import {
  applyColumnFilter,
  clearColumnFilter,
  getColumnFilterFields,
  describeColumnFilter,
  type ColumnFilterPayload
} from '@renderer/utils/songColumnFilterEdit'
const runtime = useRuntimeStore()
const iconMaskStyle = (icon: string) => ({ '--icon-mask': `url("${icon}")` })
const filterIconMaskStyle = iconMaskStyle(filterIconAsset)

const shortColumnNames = new Set([
  'cover',
  'index',
  'mixOrder',
  'duration',
  'energy',
  'dancefloorEnergy',
  'danceability',
  'rhythmicEnergy',
  'drivingScore',
  'mainSectionScore',
  'highEnergyCoverageScore',
  'dropImpact',
  'breakdownContrast',
  'peakEnergy',
  'energyRange',
  'energyConfidence',
  'fileFormat',
  'neteaseDownloadStatus'
])
const unsortableKeys = new Set(['cover', 'waveformPreview', 'myTags'])

function getShortTitle(columnName: string) {
  if (!columnName.startsWith('columns.')) return undefined
  const key = columnName.slice('columns.'.length)
  return shortColumnNames.has(key) ? props.t(`columns.short.${key}`) : undefined
}

// 类型定义
type VDraggableBinding = [list: ISongsAreaColumn[], options?: UseDraggableOptions<ISongsAreaColumn>]
// Props
const props = defineProps({
  columns: {
    type: Array as PropType<ISongsAreaColumn[]>,
    required: true
  },
  t: {
    type: Function as PropType<(key: string) => string>,
    required: true
  },
  ascendingOrder: {
    type: String,
    required: true
  },
  descendingOrder: {
    type: String,
    required: true
  },
  totalWidth: {
    type: Number,
    required: true
  },
  showIndexAction: {
    type: Boolean,
    default: false
  },
  indexActionTitle: {
    type: String,
    default: ''
  },
  indexActionDisabled: {
    type: Boolean,
    default: false
  }
})

// Emits
const emit = defineEmits<{
  (e: 'update:columns', value: ISongsAreaColumn[]): void
  (e: 'column-click', column: ISongsAreaColumn): void
  (e: 'header-contextmenu', event: MouseEvent): void
  (e: 'drag-start'): void
  (e: 'drag-end'): void
  (e: 'columns-preview', value: ISongsAreaColumn[] | null): void
  (e: 'index-action-click'): void
}>()

// 创建一个 ref 来存储可见的、可拖拽的列
const draggableVisibleColumns = ref<ISongsAreaColumn[]>([])
const draggableInstanceKey = ref(0) // 新增：用于强制重新渲染 draggable 容器的 key
const filterActiveKey = ref('')

// 监听 props.columns 的变化，仅在可见列序列变化时重建 draggable 实例，避免排序/调宽销毁整棵表头 DOM
let prevVisibleKeySignature = ''
watch(
  () => props.columns,
  (newFullColumns) => {
    const visible = newFullColumns.filter((item) => item.show)
    const nextSignature = visible.map((item) => item.key).join('\0')
    draggableVisibleColumns.value = visible
    if (filterActiveKey.value && !visible.some((item) => item.key === filterActiveKey.value)) {
      filterActiveKey.value = ''
    }
    if (prevVisibleKeySignature && nextSignature !== prevVisibleKeySignature) {
      draggableInstanceKey.value++
    }
    prevVisibleKeySignature = nextSignature
  },
  { immediate: true, deep: true }
)

// CSS 变量工具：将列宽与总宽写入同一滚动宿主，拖动中仅写 CSS 变量，结束再持久化
const headerRoot = ref<HTMLElement | null>(null)
function getHostEl(): HTMLElement | null {
  const root = headerRoot.value
  if (!root) return null
  const host = root.closest('.os-host') as HTMLElement | null
  return host || root.parentElement || document.body
}
function setColVar(key: string, px: number) {
  const host = getHostEl()
  if (!host) return
  host.style.setProperty(`--songs-col-${key}`, `${px}px`)
}
function setTotalVar(px: number) {
  const host = getHostEl()
  if (!host) return
  host.style.setProperty(`--songs-total-width`, `${px}px`)
}
function syncCssVarsFromColumns() {
  const visible = props.columns.filter((c) => c.show)
  let total = 0
  for (const c of visible) {
    const w = Math.max(MIN_WIDTH_BY_KEY[c.key] ?? 50, c.width)
    setColVar(c.key, w)
    total += w
  }
  setTotalVar(total)
}

// 列宽调整逻辑
let startX = 0
let resizingColumn: ISongsAreaColumn | null = null
let initWidth = 0
let initTotalWidth = 0
const isResizeClick = ref(false) // 用于防止调整大小时触发单击
let resizeFrame = 0
let resizedWidth = 0

const finishResize = (commitWidth: boolean) => {
  if (!resizingColumn) return
  const { key } = resizingColumn
  clearResize()
  if (commitWidth) {
    setColVar(key, resizedWidth)
    setTotalVar(initTotalWidth + resizedWidth - initWidth)
    if (resizedWidth !== initWidth) {
      emit(
        'update:columns',
        props.columns.map((col) => (col.key === key ? { ...col, width: resizedWidth } : col))
      )
    }
  }
  setTimeout(() => {
    isResizeClick.value = false
  }, 0)
}

const handleResizeBlur = () => finishResize(true)

const startResize = (e: MouseEvent, col: ISongsAreaColumn) => {
  // 仅主按钮可拖拽，封面列禁止调整宽度
  if (e.button !== 0 || col.key === 'cover') return
  e.stopPropagation()
  e.preventDefault()
  isResizeClick.value = true
  startX = e.clientX
  resizingColumn = col
  initWidth = col.width
  resizedWidth = col.width
  // 初始总宽
  initTotalWidth = props.columns.filter((c) => c.show).reduce((sum, c) => sum + (c.width || 0), 0)
  document.body.classList.add('is-col-resizing')
  document.addEventListener('mousemove', resize)
  document.addEventListener('mouseup', stopResize)
  window.addEventListener('blur', handleResizeBlur)
}

const resize = (e: MouseEvent) => {
  e.stopPropagation()
  e.preventDefault()
  if (!resizingColumn) return
  if (!(e.buttons & 1)) {
    finishResize(true)
    return
  }
  const { key } = resizingColumn
  const minWidth = MIN_WIDTH_BY_KEY[key] ?? 50
  const width = Math.max(minWidth, initWidth + e.clientX - startX)
  if (width === resizedWidth) return
  resizedWidth = width

  // 拖动中：仅更新 CSS 变量，不改动响应式数据
  if (resizeFrame) return
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0
    setColVar(key, resizedWidth)
    setTotalVar(initTotalWidth + resizedWidth - initWidth)
  })
}

const clearResize = () => {
  resizingColumn = null
  cancelAnimationFrame(resizeFrame)
  resizeFrame = 0
  document.body.classList.remove('is-col-resizing')
  document.removeEventListener('mousemove', resize)
  document.removeEventListener('mouseup', stopResize)
  window.removeEventListener('blur', handleResizeBlur)
}

const stopResize = (e: MouseEvent) => {
  e.stopPropagation()
  e.preventDefault()
  finishResize(true)
}

const autoFitColumnWidth = (col: ISongsAreaColumn) => {
  if (col.key === 'cover') return
  const host = getHostEl()
  const minWidth = MIN_WIDTH_BY_KEY[col.key] ?? 50
  const colIndex = draggableVisibleColumns.value.findIndex((item) => item.key === col.key)
  let maxMeasured = minWidth
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (ctx && headerRoot.value) {
    const headerFont = getComputedStyle(headerRoot.value).font || '13px sans-serif'
    ctx.font = headerFont
    const titleWidth = Math.ceil(ctx.measureText(props.t(col.columnName)).width) + 46
    maxMeasured = Math.max(maxMeasured, titleWidth)
    if (host && colIndex >= 0) {
      const rows = host.querySelectorAll<HTMLElement>('.song-row-columns')
      const limit = Math.min(rows.length, 60)
      if (limit > 0) {
        const rowFont = getComputedStyle(rows[0]).font
        if (rowFont) ctx.font = rowFont
      }
      for (let i = 0; i < limit; i++) {
        const cell = rows[i]?.children[colIndex] as HTMLElement | undefined
        if (!cell) continue
        const text = (cell.textContent || '').trim()
        if (!text) continue
        const measured = Math.ceil(ctx.measureText(text).width) + 28
        if (measured > maxMeasured) maxMeasured = measured
      }
    }
  }
  const fittedWidth = Math.max(minWidth, Math.min(420, maxMeasured))
  if (fittedWidth === col.width) return
  emit(
    'update:columns',
    props.columns.map((item) => (item.key === col.key ? { ...item, width: fittedWidth } : item))
  )
}

onBeforeUnmount(() => {
  if (resizingColumn) clearResize()
})

// 拖拽逻辑
// 表头 DOM 由 Sortable 在拖动中直接换位；歌曲行不读这份 DOM。
// 这里只按当前插入位置发出临时列序，松手后的 onUpdate 才提交并落盘。
type HeaderDragEvent = {
  oldDraggableIndex?: number
  newDraggableIndex?: number
}
let dragOriginKeys: string[] = []
let dragOriginIndex = -1
let lastPreviewSignature = ''

const emitColumnPreview = (keys: string[]) => {
  const signature = keys.join('\0')
  if (signature === lastPreviewSignature) return
  lastPreviewSignature = signature
  const byKey = new Map(draggableVisibleColumns.value.map((col) => [col.key, col]))
  const preview: ISongsAreaColumn[] = []
  for (const key of keys) {
    const col = byKey.get(key)
    if (!col) return
    preview.push(col)
  }
  emit('columns-preview', preview)
}

const resetColumnPreview = () => {
  dragOriginKeys = []
  dragOriginIndex = -1
  lastPreviewSignature = ''
  emit('columns-preview', null)
}

const onStartDraggable = (evt: HeaderDragEvent) => {
  dragOriginKeys = draggableVisibleColumns.value.map((col) => col.key)
  dragOriginIndex = evt.oldDraggableIndex ?? 0
  lastPreviewSignature = dragOriginKeys.join('\0')
  emit('drag-start')
}

const onChangeDraggable = (evt: HeaderDragEvent) => {
  const nextIndex = evt.newDraggableIndex
  if (nextIndex == null || nextIndex < 0 || dragOriginIndex < 0 || !dragOriginKeys.length) return
  const keys = dragOriginKeys.slice()
  const [moved] = keys.splice(dragOriginIndex, 1)
  if (!moved) return
  keys.splice(Math.min(nextIndex, keys.length), 0, moved)
  emitColumnPreview(keys)
}

const onEndDraggable = () => {
  // v-draggable 的 onUpdate 会在顺序改变后调用，那里会 emit('update:columns')
  // onEnd 只清掉拖动中的临时列序
  resetColumnPreview()
  emit('drag-end')
}

// v-draggable 的数据和选项
// vue-draggable-plus 会直接修改传入的 list (即 draggableVisibleColumns.value)
const vDraggableData = computed<VDraggableBinding>(() => [
  draggableVisibleColumns.value, // 将 draggableVisibleColumns.value 直接传递给 v-draggable
  {
    animation: 150,
    easing: 'ease',
    direction: 'horizontal',
    onUpdate: () => {
      // 当列顺序通过拖拽更新后 (draggableVisibleColumns.value 已被修改)
      // 我们需要根据 draggableVisibleColumns.value (新的可见列顺序)
      // 和 props.columns (原始完整列表，用于获取隐藏列)
      // 来重建完整的列顺序
      const newOrderedVisibleColumns = draggableVisibleColumns.value
      const reconstructedFullList: ISongsAreaColumn[] = []
      let currentVisibleIdx = 0

      for (const originalCol of props.columns) {
        if (originalCol.show) {
          // 这个 "槽位" 在原始结构中是给可见列的
          // 用 newOrderedVisibleColumns 中的下一个列来填充它
          if (currentVisibleIdx < newOrderedVisibleColumns.length) {
            reconstructedFullList.push(newOrderedVisibleColumns[currentVisibleIdx])
            currentVisibleIdx++
          } else {
          }
        } else {
          // 这个 "槽位" 是给隐藏列的，保留它
          reconstructedFullList.push(originalCol)
        }
      }
      emit('update:columns', reconstructedFullList)
    },
    onStart: onStartDraggable,
    onChange: onChangeDraggable,
    onEnd: onEndDraggable
  }
])
onMounted(() => {
  syncCssVarsFromColumns()
})
watch(
  () => props.columns,
  () => {
    // 列变化（顺序/显示/宽度）时，同步 CSS 变量
    syncCssVarsFromColumns()
  },
  { deep: true }
)

// 处理列头点击事件（用于排序）
const handleColumnClick = (col: ISongsAreaColumn) => {
  if (isResizeClick.value) {
    return // 如果正在调整大小（或刚刚调整完），则不触发点击
  }
  emit('column-click', col)
}

const activeFilterColumn = computed(
  () => draggableVisibleColumns.value.find((col) => col.key === filterActiveKey.value) ?? null
)
function openFilterDialog(column: ISongsAreaColumn) {
  if (column.filterType) filterActiveKey.value = column.key
}
function closeFilterDialog() {
  filterActiveKey.value = ''
}
function updateFilter(column: ISongsAreaColumn, payload?: ColumnFilterPayload) {
  emit(
    'update:columns',
    props.columns.map((current) => {
      if (current.key !== column.key) return current
      return payload ? applyColumnFilter(current, payload) : clearColumnFilter(current)
    })
  )
  closeFilterDialog()
}

function getFilterPrefix(col: ISongsAreaColumn): string {
  if (col.filterType === 'tags') return props.t('myTags.filterTitle')
  if (col.key === 'key') return props.t('filters.filterByKey')
  if (col.filterType === 'duration') return props.t('filters.filterByDuration')
  if (col.filterType === 'bpm') return props.t('filters.filterByBpm')
  if (col.filterType === 'date') return props.t('filters.filterByDate')
  if (col.filterType === 'rating') return props.t('filters.filterByRating')
  if (col.filterType === 'color') return props.t('filters.filterByColor')
  if (col.filterType === 'quality') return props.t('collectionHealth.quality.filterTitle')
  if (col.filterType === 'number') {
    const specificKey = `filters.filterBy.${col.key}`
    const translated = props.t(specificKey)
    return translated === specificKey ? props.t('filters.filterByNumber') : translated
  }
  return props.t('filters.filterByText')
}

function handleColumnKeydown(col: ISongsAreaColumn, event: KeyboardEvent) {
  if (unsortableKeys.has(col.key) || event.isComposing || event.keyCode === 229 || event.repeat) {
    return
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    handleColumnClick(col)
  }
}

function getFilterTooltip(col: ISongsAreaColumn): string {
  const prefix = getFilterPrefix(col)
  if (!col.filterActive) return prefix
  const style = runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
  const detail = describeColumnFilter(col, style).trim()
  if (!detail) return prefix
  if (col.filterType === 'tags') return detail
  return `${prefix}: ${detail}`
}

// 处理表头区域的右键菜单事件
const handleContextMenu = (event: MouseEvent) => {
  emit('header-contextmenu', event)
}

const handleIndexActionClick = () => {
  if (!props.showIndexAction || props.indexActionDisabled) return
  emit('index-action-click')
}
</script>

<template>
  <div
    ref="headerRoot"
    :key="draggableInstanceKey"
    v-draggable="vDraggableData"
    class="songListHeader songItem lightBackground"
    data-user-guide-target="songs-header"
    :style="{
      position: 'sticky',
      top: '0',
      'z-index': '10',
      'background-color': 'var(--bg-elev)',
      'border-bottom': '1px solid var(--border)',
      'min-width': `var(--songs-total-width, ${totalWidth}px)`
    }"
    @contextmenu.stop="handleContextMenu"
  >
    <div
      v-for="col of draggableVisibleColumns"
      :key="col.key"
      class="unselectable header-column lightBackground"
      :class="{ 'is-sortable': !unsortableKeys.has(col.key) }"
      role="columnheader"
      :tabindex="!unsortableKeys.has(col.key) ? 0 : undefined"
      :aria-sort="
        unsortableKeys.has(col.key)
          ? undefined
          : col.order === 'asc'
            ? 'ascending'
            : col.order === 'desc'
              ? 'descending'
              : 'none'
      "
      :data-user-guide-target="col.key === 'index' ? 'songs-index-col' : undefined"
      :style="{
        width: `var(--songs-col-${col.key}, ${col.width}px)`,
        color: col.order ? 'var(--accent)' : 'var(--text)'
      }"
      @click="!unsortableKeys.has(col.key) && handleColumnClick(col)"
      @keydown.self="handleColumnKeydown(col, $event)"
    >
      <SongListColumnTitle
        :full-title="t(col.columnName)"
        :short-title="getShortTitle(col.columnName)"
      />
      <span v-if="!unsortableKeys.has(col.key)" class="sort-slot" aria-hidden="true">
        <span
          v-if="col.order"
          class="mask-icon sort-icon"
          :style="iconMaskStyle(col.order === 'asc' ? ascendingOrder : descendingOrder)"
        ></span>
      </span>
      <div v-if="col.key === 'index' && props.showIndexAction" class="header-action">
        <bubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          class="headerActionButton"
          type="button"
          :title="props.indexActionTitle"
          :max-width="220"
          :aria-label="props.indexActionTitle"
          :disabled="props.indexActionDisabled"
          @click.stop="handleIndexActionClick"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
          >
            <path
              d="M4 3.5H10M4 7H10M4 10.5H10"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
            />
            <path
              d="M2.2 2.5L1.2 3.5L2.2 4.5"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path
              d="M11.8 9.5L12.8 10.5L11.8 11.5"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </bubbleBoxTrigger>
      </div>
      <bubbleBoxTrigger
        v-else-if="col.key !== 'index' && col.filterType"
        tag="button"
        type="button"
        class="filter-icon-btn"
        :class="{ 'is-active': col.filterActive }"
        :title="getFilterTooltip(col)"
        :aria-label="getFilterTooltip(col)"
        @click.stop="openFilterDialog(col)"
      >
        <span class="mask-icon filter-icon" :style="filterIconMaskStyle" aria-hidden="true" />
      </bubbleBoxTrigger>
      <div
        v-if="col.key !== 'cover'"
        class="resize-handle"
        @mousedown.stop="startResize($event, col)"
        @click.stop
        @dblclick.stop.prevent="autoFitColumnWidth(col)"
      ></div>
    </div>
    <Teleport to="body">
      <KeyFilterDialog
        v-if="activeFilterColumn && activeFilterColumn.key === 'key'"
        :selected="parseSelectedKeyFilter(activeFilterColumn.filterValue || '') || []"
        :style-name="runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'"
        @confirm="(keys) => updateFilter(activeFilterColumn!, { type: 'keys', keys })"
        @clear="updateFilter(activeFilterColumn!)"
        @cancel="closeFilterDialog"
      />
      <filterDialog
        v-else-if="activeFilterColumn && activeFilterColumn.filterType"
        v-bind="getColumnFilterFields(activeFilterColumn)"
        @confirm="updateFilter(activeFilterColumn!, $event)"
        @clear="updateFilter(activeFilterColumn!)"
        @cancel="closeFilterDialog"
      />
    </Teleport>
  </div>
</template>

<style lang="scss" scoped>
/* 从 songsArea.vue 迁移并调整的相关样式 */
.songListHeader {
  height: 30px;
  display: flex;
  font-size: 14px;
}

:global(body.is-col-resizing) {
  cursor: col-resize !important;
  user-select: none !important;
}

.header-column {
  display: flex;
  align-items: center;
  flex: none;
  height: 100%;
  padding-inline-start: 10px;
  box-sizing: border-box;
  border-inline-end: 1px solid var(--border);
  line-height: 30px;

  &.is-sortable {
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
  }
}

.lightBackground {
  background-color: var(--bg);
  border-bottom: 1px solid var(--border);
  box-sizing: border-box;
}

.unselectable {
  -webkit-user-select: none;
  -moz-user-select: none;
  -ms-user-select: none;
  user-select: none;
}

.resize-handle {
  flex: 0 0 5px;
  height: 100%;
  cursor: e-resize;
}

.header-action {
  display: flex;
  align-items: center;
  flex: none;
}

.headerActionButton {
  width: 24px;
  height: 22px;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border));
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg) 78%, var(--accent) 22%);
  color: color-mix(in srgb, var(--accent) 72%, var(--text));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--bg-elev) 78%, transparent);

  &:hover:not(:disabled) {
    background: color-mix(in srgb, var(--bg) 60%, var(--accent) 40%);
    border-color: color-mix(in srgb, var(--accent) 52%, var(--border));
    color: var(--accent);
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  &:disabled {
    opacity: 0.55;
    cursor: default;
  }
}

/* 如果需要，可以从 songsArea.vue 复制其他相关样式，例如 .unselectable */

.filter-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: var(--z-dialog);
}
.filter-modal {
  min-width: 360px;
  max-width: 520px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 16px 16px 12px;
  box-shadow: 0 12px 48px rgba(0, 0, 0, 0.55);
}
.filter-title {
  color: var(--text);
  font-size: 12px;
  margin-bottom: 8px;
}
.filter-input {
  width: 100%;
  height: 28px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  padding: 0 8px;
  outline: none;
}
.op-group {
  display: flex;
  gap: 12px;
  margin-bottom: 8px;
  color: var(--text);
}
.op-item input {
  margin-right: 4px;
}
.quick-set {
  margin-top: 8px;
  display: flex;
  gap: 8px;
}
.tag {
  height: 24px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  border-radius: 4px;
  padding: 0 8px;
}
.btns {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 12px;
}
.btns .primary {
  background: var(--accent);
  color: #ffffff;
  border: none;
  border-radius: 4px;
  height: 28px;
  padding: 0 10px;
}
.btns .danger {
  background: var(--bg-elev);
  color: #ff7b7b;
  border: 1px solid var(--border);
  border-radius: 4px;
  height: 28px;
  padding: 0 10px;
}
.mask-icon {
  display: inline-block;
  background-color: currentColor;
  mask-image: var(--icon-mask);
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
  -webkit-mask-image: var(--icon-mask);
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-position: center;
  -webkit-mask-size: contain;
}

.sort-slot {
  display: flex;
  flex: 0 0 14px;
  height: 20px;
}

.sort-icon {
  width: 100%;
  height: 100%;
  cursor: pointer;
}

.filter-icon-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  color: var(--text-weak);

  &:hover {
    color: var(--text);
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  &.is-active {
    color: var(--accent);
  }
}

.filter-icon {
  width: 18px;
  height: 20px;
  pointer-events: none;
}
</style>
