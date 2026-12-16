<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import type { OverlayScrollbars } from 'overlayscrollbars'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useCustomFileSelector } from './useCustomFileSelector'
import { useFixedVirtualList } from './useFixedVirtualList'
import type {
  CustomFileSelectorEmits,
  CustomFileSelectorProps,
  FileSystemItem,
  SelectedItem
} from './types'

const FILE_ROW_HEIGHT = 28
const SELECTED_ROW_HEIGHT = 40

const props = withDefaults(defineProps<CustomFileSelectorProps>(), {
  visible: false,
  multiSelect: true,
  allowMixedSelection: true,
  initialSelectedPaths: () => []
})
const emit = defineEmits<CustomFileSelectorEmits>()

const {
  visible,
  currentPath,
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
  shortcutScope,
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
} = useCustomFileSelector(props, emit)

const searchInputRef = useTemplateRef<HTMLInputElement>('searchInputRef')
const { keepTabInDialog } = useDialogFocus(modalRef)
useSearchFocusTarget({
  getInput: () => searchInputRef.value,
  scope: shortcutScope,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})

const fileVirtual = useFixedVirtualList(filteredTree, {
  rowHeight: FILE_ROW_HEIGHT,
  overscan: 12,
  fallbackVisibleRows: 18
})
const selectedVirtual = useFixedVirtualList(selectedItems, {
  rowHeight: SELECTED_ROW_HEIGHT,
  overscan: 8,
  fallbackVisibleRows: 12
})
const tooltipAnchor = shallowRef<HTMLElement | null>(null)
const tooltipTitle = ref('')
const fileOptionId = (index: number) => `${shortcutScope}-file-${index}`
const activeFileOptionId = computed(() => {
  const index = lastActiveIndex.value
  if (isLoading.value || index === null) return undefined
  if (fileVirtual.visibleEntries.value.some((entry) => entry.index === index)) {
    return fileOptionId(index)
  }
  return undefined
})

const attachFileViewport = (instance: OverlayScrollbars) => {
  fileVirtual.attachViewport(instance.elements().viewport)
  if (lastActiveIndex.value !== null) fileVirtual.scrollToIndex(lastActiveIndex.value)
}

const attachSelectedViewport = (instance: OverlayScrollbars) => {
  selectedVirtual.attachViewport(instance.elements().viewport)
}

const setTooltip = (event: MouseEvent, title: string) => {
  tooltipAnchor.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  tooltipTitle.value = title
}

const clearTooltip = () => {
  tooltipAnchor.value = null
  tooltipTitle.value = ''
}

const handleRemoveSelectedItem = (path: string) => {
  clearTooltip()
  removeSelectionByPath(path)
  fileListRef.value?.focus({ preventScroll: true })
}

const handleClearSelection = () => {
  clearTooltip()
  clearSelection()
  fileListRef.value?.focus({ preventScroll: true })
}

const formatItemSize = (item: FileSystemItem) => {
  const size = getItemSize(item)
  return typeof size === 'number' ? formatFileSize(size) : '-'
}

const isSpecialItem = (item: FileSystemItem) => Boolean(item.isSpecial)
const getSelectedItemIcon = (item: SelectedItem) => getItemIcon(item)

setScrollToIndexHandler(fileVirtual.scrollToIndex)

watch(
  [fileVirtual.visibleEntries, isLoading],
  ([entries, loading]) => {
    if (!loading) void requestFileSizes(entries.map((entry) => entry.item))
  },
  { immediate: true }
)

watch(searchQuery, () => {
  fileVirtual.resetScroll()
  clearTooltip()
})

watch(visible, (isVisible) => {
  if (!isVisible) {
    fileVirtual.attachViewport(null)
    selectedVirtual.attachViewport(null)
    clearTooltip()
  }
})

onUnmounted(() => {
  setScrollToIndexHandler(null)
})
</script>

<template>
  <div
    v-if="visible"
    class="dialog unselectable file-selector-dialog dialog-visible"
    @pointerdown.self.prevent="modalRef?.focus({ preventScroll: true })"
  >
    <div
      ref="modalRef"
      v-dialog-drag="'.dialog-title'"
      class="inner file-selector-modal"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="`${shortcutScope}-title`"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown="handleKeyDown"
    >
      <div :id="`${shortcutScope}-title`" class="dialog-title dialog-header">
        <span>{{ t('fileSelector.title') }}</span>
      </div>
      <div class="file-selector-content">
        <div class="path-navigation">
          <div class="path-breadcrumb">
            <button
              class="back-button"
              type="button"
              :disabled="!canNavigateUp"
              @click="navigateUp"
            >
              {{ t('fileSelector.navigateUp') }}
            </button>
            <bubbleBoxTrigger
              v-if="currentPath"
              tag="span"
              class="path-current"
              :title="currentPath"
            >
              {{ currentPath }}
            </bubbleBoxTrigger>
            <span v-else class="path-current">{{ t('fileSelector.rootLabel') }}</span>
          </div>
          <div class="path-search">
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="text"
              :aria-label="t('fileSelector.searchPlaceholder')"
              :placeholder="t('fileSelector.searchPlaceholder')"
              class="search-input"
            />
          </div>
        </div>

        <div class="main-content">
          <div class="file-list-container">
            <div class="file-list-header">
              <span class="header-name">{{ t('fileSelector.name') }}</span>
              <span class="header-size">{{ t('fileSelector.size') }}</span>
              <span class="header-type">{{ t('fileSelector.type') }}</span>
            </div>

            <div v-if="directoryLoadFailed" class="directory-error">
              <span role="status">{{ t('fileSelector.loadFailed') }}</span>
              <button type="button" class="retry-button" @click="retryLocation">
                {{ t('common.retry') }}
              </button>
            </div>
            <div
              ref="fileListRef"
              class="file-list-body"
              role="listbox"
              tabindex="0"
              :aria-label="t('fileSelector.title')"
              :aria-multiselectable="props.multiSelect"
              :aria-activedescendant="activeFileOptionId"
              :aria-busy="isLoading"
            >
              <div v-if="isLoading" class="loading-state">
                <div class="loading-spinner"></div>
                <span>{{ t('fileSelector.loading') }}</span>
              </div>
              <div v-else-if="!filteredTree.length && !directoryLoadFailed" class="loading-state">
                <span>{{
                  t(searchQuery.trim() ? 'fileSelector.noResults' : 'fileSelector.noFiles')
                }}</span>
              </div>
              <OverlayScrollbarsComponent
                v-else
                :options="scrollbarOptions"
                element="div"
                class="file-list"
                defer
                @os-initialized="attachFileViewport"
                @os-destroyed="fileVirtual.attachViewport(null)"
                @os-scroll="clearTooltip"
              >
                <div
                  class="virtual-list-space"
                  :style="{ height: `${fileVirtual.totalHeight.value}px` }"
                >
                  <div
                    class="virtual-list-window"
                    :style="{ transform: `translateY(${fileVirtual.offsetTop.value}px)` }"
                  >
                    <div
                      v-for="entry in fileVirtual.visibleEntries.value"
                      :key="entry.item.path"
                      class="file-item-wrapper"
                      role="presentation"
                    >
                      <div
                        :id="fileOptionId(entry.index)"
                        class="file-item"
                        :class="{
                          'is-directory': entry.item.type === 'directory',
                          'is-file': entry.item.type === 'file',
                          'is-selected': isItemSelected(entry.item),
                          'is-active': entry.index === lastActiveIndex
                        }"
                        role="option"
                        :aria-selected="isItemSelected(entry.item)"
                        :data-index="entry.index"
                        :data-path="entry.item.path"
                        @click="handleItemClick(entry.item, entry.index, $event)"
                        @dblclick="handleItemDoubleClick(entry.item)"
                      >
                        <div class="item-icon">
                          <img :src="getItemIcon(entry.item)" alt="" />
                        </div>
                        <div class="item-name-wrapper">
                          <div class="item-name" @mouseenter="setTooltip($event, entry.item.name)">
                            {{ entry.item.name }}
                          </div>
                        </div>
                        <div class="item-size">{{ formatItemSize(entry.item) }}</div>
                        <div v-if="entry.item.type === 'file'" class="item-type">
                          {{ entry.item.name.split('.').pop()?.toUpperCase() }}
                        </div>
                        <div v-else class="item-type">
                          {{
                            isSpecialItem(entry.item)
                              ? t('fileSelector.commonFolder')
                              : isDrive(entry.item)
                                ? t('fileSelector.drive')
                                : t('fileSelector.folder')
                          }}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </OverlayScrollbarsComponent>
            </div>
          </div>

          <div class="selected-panel">
            <div class="selected-header">
              <h4 class="selected-title">
                {{ t('fileSelector.selectedItems') }}
                <span class="selected-count">({{ selectedCount }})</span>
              </h4>
              <button
                type="button"
                class="clear-btn"
                :disabled="selectedCount === 0"
                @click="handleClearSelection"
              >
                {{ t('fileSelector.clearAll') }}
              </button>
            </div>

            <div class="selected-stats">
              <span v-if="selectedFilesCount > 0" class="stat-item">
                {{ t('fileSelector.filesSelected', { count: selectedFilesCount }) }}
              </span>
              <span v-if="selectedFoldersCount > 0" class="stat-item">
                {{ t('fileSelector.foldersSelected', { count: selectedFoldersCount }) }}
              </span>
            </div>

            <OverlayScrollbarsComponent
              v-if="selectedCount > 0"
              :options="scrollbarOptions"
              element="div"
              class="selected-list"
              defer
              @os-initialized="attachSelectedViewport"
              @os-destroyed="selectedVirtual.attachViewport(null)"
              @os-scroll="clearTooltip"
            >
              <div
                class="virtual-list-space"
                :style="{ height: `${selectedVirtual.totalHeight.value}px` }"
              >
                <div
                  class="virtual-list-window"
                  :style="{ transform: `translateY(${selectedVirtual.offsetTop.value}px)` }"
                >
                  <div
                    v-for="entry in selectedVirtual.visibleEntries.value"
                    :key="entry.item.path"
                    class="selected-item-wrapper"
                  >
                    <div class="selected-item">
                      <div class="selected-icon">
                        <img :src="getSelectedItemIcon(entry.item)" alt="" />
                      </div>
                      <div class="selected-info">
                        <div
                          class="selected-name"
                          @mouseenter="setTooltip($event, entry.item.name)"
                        >
                          {{ entry.item.name }}
                        </div>
                        <div
                          class="selected-path"
                          @mouseenter="setTooltip($event, entry.item.path)"
                        >
                          {{ entry.item.path }}
                        </div>
                      </div>
                      <button
                        class="remove-btn"
                        type="button"
                        :aria-label="t('fileSelector.removeItem', { name: entry.item.name })"
                        @click="handleRemoveSelectedItem(entry.item.path)"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </OverlayScrollbarsComponent>

            <div v-else class="empty-selection">
              {{ t('fileSelector.noSelection') }}
            </div>
          </div>
        </div>

        <DialogActionFooter
          :action-label="
            willUseCurrentFolder
              ? t('fileSelector.useCurrentFolder')
              : t('fileSelector.useSelection')
          "
          :action-disabled="!canConfirm"
          :action-disabled-hint="confirmDisabledHint"
          @confirm="confirm"
          @cancel="cancel"
        />
      </div>
      <bubbleBox :dom="tooltipAnchor || undefined" :title="tooltipTitle" :max-width="320" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.file-selector-dialog {
  z-index: var(--z-dialog-raised);
}

.file-selector-modal {
  width: 700px;
  height: 450px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 32px);
  display: flex;
  flex-direction: column;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  user-select: none;
  -webkit-user-select: none;
  color: var(--text);
}

.file-selector-content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* 路径导航 */
.path-navigation {
  padding: 10px 12px;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;

  .path-breadcrumb {
    display: flex;
    align-items: center;
    flex: 1 1 auto;
    min-width: 0; // 允许内容收缩，避免把右侧搜索框挤出
    font-size: 12px;
    color: var(--text);
    gap: 8px;

    .back-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 4px 8px;
      border: 1px solid var(--border);
      border-radius: 4px;
      background: var(--bg-elev);
      color: var(--text);
      font-size: 12px;
      cursor: pointer;
      transition:
        background-color 0.2s,
        border-color 0.2s;
      min-width: 80px;

      &:hover:not(:disabled) {
        background: var(--hover);
        border-color: var(--accent);
        color: var(--text);
      }

      &:disabled {
        cursor: not-allowed;
        background: var(--bg);
        color: var(--text-weak);
        border-color: var(--border);
      }

      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
      }
    }

    .path-current {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .path-search {
    flex: 0 1 160px;
    min-width: 92px;
    .search-input {
      width: 100%;
      box-sizing: border-box;
      height: 25px;
      padding: 0 8px;
      border: 1px solid var(--border);
      border-radius: 4px;
      font-size: 12px;
      background: var(--bg-elev);
      color: var(--text);

      &:focus {
        outline: none;
        border-color: var(--accent);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent);
      }

      &::placeholder {
        color: var(--text-weak);
      }
    }
  }
}

/* 主要内容区域 */
.main-content {
  flex: 1;
  display: flex;
  min-height: 0;
  height: 100%;
}

.virtual-list-space {
  position: relative;
  width: 100%;
}

.virtual-list-window {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  will-change: transform;
}

/* 文件列表 */
.file-list-container {
  --file-size-width: 70px;
  --file-type-width: 80px;
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  min-width: 0;
  min-height: 0;

  .file-list-header {
    display: flex;
    padding: 6px 12px;
    background: var(--bg-elev);
    border-bottom: 1px solid var(--border);
    font-size: 11px;
    font-weight: 500;
    color: var(--text-weak);
    text-transform: uppercase;

    span {
      flex: 1;
      min-width: 0;

      &:nth-child(2) {
        flex: 0 0 var(--file-size-width);
        text-align: right;
      }

      &:nth-child(3) {
        flex: 0 0 var(--file-type-width);
        text-align: right;
      }
    }
  }

  .file-list-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    outline: none;

    &:focus-visible {
      box-shadow: inset 0 0 0 1px var(--accent);
    }

    &:focus-visible .file-item.is-active {
      outline: 1px solid var(--accent);
      outline-offset: -2px;
    }
  }

  .directory-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 12px;
    gap: 8px;
    font-size: 12px;
    color: var(--danger-text);
    border-bottom: 1px solid var(--border);

    .retry-button {
      color: var(--text);
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 3px 8px;
      cursor: pointer;

      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
      }
    }
  }

  .loading-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex: 1;
    color: var(--text-weak);
    font-size: 14px;

    .loading-spinner {
      width: 32px;
      height: 32px;
      border: 3px solid var(--hover);
      border-top: 3px solid var(--accent);
      border-radius: 50%;
      animation: spin 1s linear infinite;
      margin-bottom: 12px;
    }
  }

  .file-list {
    flex: 1;
    height: 100%;
    padding: 2px 0;
    overflow: hidden;

    .file-item-wrapper {
      width: 100%;
      height: 28px;
    }

    .file-item {
      display: flex;
      align-items: center;
      height: 28px;
      padding: 4px 12px;
      box-sizing: border-box;
      cursor: default;
      border-bottom: 1px solid var(--border);
      transition: background-color 0.2s;

      &:hover {
        background-color: var(--hover);
      }

      &.is-selected {
        background-color: var(--hover);
        border-color: var(--accent);
      }

      .item-icon {
        flex: 0 0 18px;
        text-align: center;
        margin-right: 8px;
        font-size: 14px;

        img {
          width: 18px;
          height: 18px;
          object-fit: contain;
          display: block;
          filter: var(--songlist-icon-filter);
        }
      }

      .item-name-wrapper {
        flex: 1;
        min-width: 0;
        margin-right: 8px;
      }

      .item-name {
        font-size: 12px;
        color: var(--text);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .item-size {
        flex: 0 0 var(--file-size-width);
        text-align: right;
        font-size: 11px;
        color: var(--text-weak);
      }

      .item-type {
        flex: 0 0 var(--file-type-width);
        text-align: right;
        font-size: 10px;
        color: var(--text-weak);
        text-transform: uppercase;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
  }
}

/* 选中项目面板 */
.selected-panel {
  width: 200px;
  min-height: 0;
  background: var(--bg-elev);
  border-left: 1px solid var(--border);
  display: flex;
  flex-direction: column;

  .selected-header {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    display: flex;
    justify-content: space-between;
    align-items: center;

    .selected-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--text);
      margin: 0;

      .selected-count {
        color: var(--accent);
        font-weight: normal;
      }
    }

    .clear-btn {
      height: 20px;
      line-height: 20px;
      padding: 0 8px;
      border-radius: 4px;
      background-color: var(--hover);
      color: var(--text);
      border: none;
      font-size: 11px;
      cursor: pointer;
      transition: background-color 0.2s;

      &:hover:not(:disabled) {
        background: color-mix(in srgb, var(--hover) 85%, var(--text));
      }

      &:disabled {
        background: var(--hover);
        color: var(--text-weak);
        cursor: not-allowed;
      }

      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
      }
    }
  }

  .selected-stats {
    padding: 6px 10px;
    background: var(--bg-elev);
    font-size: 11px;
    color: var(--text-weak);

    .stat-item {
      display: inline-block;
      margin-right: 8px;

      &:last-child {
        margin-right: 0;
      }
    }
  }

  .selected-list {
    flex: 1;
    height: 100%;
    padding: 6px;
    overflow: hidden;

    .selected-item-wrapper {
      height: 40px;
    }

    .selected-item {
      display: flex;
      align-items: center;
      height: 37px;
      padding: 4px 6px;
      margin-bottom: 3px;
      box-sizing: border-box;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 3px;
      cursor: default;
      gap: 4px;

      .selected-icon {
        flex: 0 0 16px;
        text-align: center;
        margin-right: 6px;
        font-size: 12px;

        img {
          width: 16px;
          height: 16px;
          object-fit: contain;
          display: block;
          filter: var(--songlist-icon-filter);
        }
      }

      .selected-info {
        flex: 1;
        min-width: 0;

        .selected-name {
          font-size: 11px;
          font-weight: 500;
          color: var(--text);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .selected-path {
          font-size: 9px;
          color: var(--text-weak);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
      }

      .remove-btn {
        flex: 0 0 auto;
        background: none;
        border: none;
        color: var(--text-weak);
        cursor: pointer;
        font-size: 12px;
        padding: 0;
        width: 16px;
        height: 16px;
        border-radius: 3px;
        display: flex;
        align-items: center;
        justify-content: center;

        &:hover,
        &:focus-visible {
          color: var(--text);
          background: var(--hover);
        }

        &:focus-visible {
          outline: 1px solid var(--accent);
          outline-offset: 1px;
        }
      }
    }
  }

  .empty-selection {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-weak);
    font-size: 12px;
    font-style: italic;
  }
}

@media (max-width: 580px) {
  .main-content {
    flex-direction: column;
  }

  .file-list-container {
    flex: 2 1 0;
  }

  .selected-panel {
    flex: 1 1 0;
    width: auto;
    border-top: 1px solid var(--border);
    border-left: 0;
  }

  .selected-panel .selected-stats:empty {
    display: none;
  }
}

/* 动画 */
@keyframes spin {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}
</style>
