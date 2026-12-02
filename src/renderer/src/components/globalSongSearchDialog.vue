<script setup lang="ts">
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import BubbleBoxTrigger from './bubbleBoxTrigger.vue'
import PlaylistSearchText from '@renderer/pages/modules/songsArea/SongListRows/PlaylistSearchText.vue'
import { scrollIntoContainerView } from '@renderer/utils/scrollIntoContainerView'

const props = defineProps<{ embedded?: boolean }>()

type CoreLibraryName = 'FilterLibrary' | 'CuratedLibrary' | 'MixtapeLibrary' | 'RecycleBin'

export type GlobalSongSearchDialogItem = {
  id: string
  filePath: string
  fileName: string
  title: string
  artist: string
  album: string
  genre: string
  label: string
  duration: string
  keyText: string
  bpm?: number
  container: string
  songListUUID: string
  songListName: string
  songListPath: string
  libraryName: CoreLibraryName
  score: number
}

const emits = defineEmits<{
  (e: 'cancel'): void
  (e: 'locate', payload: GlobalSongSearchDialogItem): void
  (e: 'play', payload: GlobalSongSearchDialogItem): void
}>()

const scope = uuidV4()
const playShortcut = window.electron.process.platform === 'darwin' ? '⌘ Enter' : 'Ctrl+Enter'
const keyword = ref('')
const loading = ref(false)
const queryFailed = ref(false)
const retryCount = ref(0)
const results = ref<GlobalSongSearchDialogItem[]>([])
const selectedIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)
useSearchFocusTarget({
  getInput: () => inputRef.value,
  scope,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})
const resultListRef = ref<InstanceType<typeof OverlayScrollbarsComponent> | null>(null)
const actionFeedback = ref('')
let feedbackTimer: ReturnType<typeof setTimeout> | null = null

const { dialogVisible, closeWithAnimation } = useDialogTransition()

const selectedItem = computed(() => {
  const index = selectedIndex.value
  if (index < 0 || index >= results.value.length) return null
  return results.value[index] || null
})

const placeholder = computed(() => {
  if (loading.value) return t('common.loading')
  if (queryFailed.value) return t('search.globalSongQueryFailed')
  return keyword.value.trim() ? t('filters.noResults') : t('search.globalSongEmptyHint')
})

const retrySearch = () => {
  inputRef.value?.focus()
  retryCount.value++
}

const getLibraryLabel = (libraryName: CoreLibraryName) => {
  if (libraryName === 'CuratedLibrary') return t('library.curated')
  if (libraryName === 'MixtapeLibrary') return t('library.mixtapeLibrary')
  if (libraryName === 'RecycleBin') return t('recycleBin.recycleBin')
  return t('library.filter')
}

const getSongListPathText = (item: GlobalSongSearchDialogItem) =>
  item.songListPath || item.songListName || '-'

const getMetaLineText = (item: GlobalSongSearchDialogItem) => {
  const parts: string[] = []
  if (item.genre) parts.push(item.genre)
  if (item.label) parts.push(item.label)
  if (item.container) parts.push(item.container)
  if (item.duration) parts.push(item.duration)
  if (item.keyText) parts.push(item.keyText)
  if (typeof item.bpm === 'number' && Number.isFinite(item.bpm)) {
    parts.push(`BPM ${formatBpmDisplay(item.bpm)}`)
  }
  return parts.join(' · ')
}

const queryTokens = computed(() => {
  const raw = String(keyword.value || '').trim()
  if (!raw) return [] as string[]
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const part of raw.split(/\s+/)) {
    const token = part.trim()
    if (!token) continue
    const key = token.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tokens.push(token)
  }
  tokens.sort((a, b) => b.length - a.length)
  return tokens
})

const closeDialog = () => {
  closeWithAnimation(() => emits('cancel'))
}

const focusInput = () => {
  if (props.embedded) return
  nextTick(() => {
    inputRef.value?.focus()
    inputRef.value?.select()
  })
}

const keepSelectionVisible = () => {
  nextTick(() => {
    const host = resultListRef.value?.osInstance()?.elements().viewport
    if (!host) return
    const active = host.querySelector<HTMLElement>('.result-item.active')
    if (!active) return
    if (props.embedded) scrollIntoContainerView(active, host)
    else active.scrollIntoView({ block: 'nearest' })
  })
}

const showActionFeedback = (message: string) => {
  actionFeedback.value = message
  if (feedbackTimer) {
    clearTimeout(feedbackTimer)
    feedbackTimer = null
  }
  feedbackTimer = setTimeout(() => {
    actionFeedback.value = ''
    feedbackTimer = null
  }, 1200)
}

watch(
  [() => keyword.value.trim(), retryCount],
  ([query], _previous, onCleanup) => {
    results.value = []
    selectedIndex.value = 0
    actionFeedback.value = ''
    queryFailed.value = false
    loading.value = Boolean(query)
    if (!query) return

    let active = true
    const timer = setTimeout(async () => {
      try {
        const response = await window.electron.ipcRenderer.invoke('song-search:query', {
          keyword: query,
          limit: 80
        })
        if (!active) return
        if (Array.isArray(response?.items)) results.value = response.items
        else queryFailed.value = true
      } catch {
        if (active) queryFailed.value = true
      } finally {
        if (active) {
          loading.value = false
          actionFeedback.value = ''
        }
      }
    }, 60)
    onCleanup(() => {
      active = false
      clearTimeout(timer)
    })
  },
  { flush: 'sync' }
)

watch(
  () => selectedIndex.value,
  () => {
    keepSelectionVisible()
  }
)

watch(
  () => results.value.length,
  (size) => {
    if (!size) return
    keepSelectionVisible()
  }
)

const moveSelection = (delta: number) => {
  if (!results.value.length) return
  const max = results.value.length - 1
  if (selectedIndex.value < 0 || selectedIndex.value > max) {
    selectedIndex.value = 0
    return
  }
  let next = selectedIndex.value + delta
  if (next < 0) next = max
  if (next > max) next = 0
  selectedIndex.value = next
}

const locateSelected = () => {
  const item = selectedItem.value
  if (!item) {
    showActionFeedback(placeholder.value)
    return
  }
  closeWithAnimation(() => emits('locate', item))
}

const playSelected = () => {
  const item = selectedItem.value
  if (!item) {
    showActionFeedback(placeholder.value)
    return
  }
  closeWithAnimation(() => emits('play', item))
}

const locateByMouse = (item: GlobalSongSearchDialogItem) => {
  closeWithAnimation(() => emits('locate', item))
}

const playResult = (item: GlobalSongSearchDialogItem) => {
  closeWithAnimation(() => emits('play', item))
}

const setSelectedIndex = (index: number) => {
  selectedIndex.value = index
}

const handleInputKeydown = (event: KeyboardEvent) => {
  if (event.isComposing) return
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveSelection(-1)
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveSelection(1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    if (event.ctrlKey || event.metaKey) {
      playSelected()
      return
    }
    locateSelected()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    closeDialog()
  }
}

onMounted(() => {
  utils.setHotkeysScpoe(scope)
  hotkeys('esc', scope, () => {
    closeDialog()
    return false
  })
  hotkeys('enter', scope, () => {
    locateSelected()
    return false
  })
  hotkeys('ctrl+enter,command+enter', scope, () => {
    playSelected()
    return false
  })
  hotkeys('up', scope, () => {
    moveSelection(-1)
    return false
  })
  hotkeys('down', scope, () => {
    moveSelection(1)
    return false
  })
  focusInput()
  void window.electron.ipcRenderer.invoke('song-search:warmup').catch(() => {})
})

onUnmounted(() => {
  utils.delHotkeysScope(scope)
  if (feedbackTimer) {
    clearTimeout(feedbackTimer)
    feedbackTimer = null
  }
})
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner"
      style="width: 820px; height: 560px; display: flex; flex-direction: column"
    >
      <div class="dialog-title dialog-header">
        <span>{{ t('menu.globalSongSearch') }}</span>
      </div>
      <div class="search-bar">
        <input
          ref="inputRef"
          v-model="keyword"
          class="search-input"
          type="text"
          :placeholder="t('search.globalSongPlaceholder')"
          @keydown="handleInputKeydown"
        />
      </div>
      <div class="result-panel">
        <div v-if="!results.length" class="result-placeholder">
          <span role="status">{{ placeholder }}</span>
          <button
            v-if="queryFailed"
            type="button"
            class="button"
            @keydown.enter.exact.stop.prevent="retrySearch"
            @click="retrySearch"
          >
            {{ t('common.retry') }}
          </button>
        </div>
        <OverlayScrollbarsComponent
          v-else
          ref="resultListRef"
          class="result-list"
          :options="{
            scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
            overflow: { x: 'hidden', y: 'scroll' }
          }"
        >
          <div class="result-rows">
            <div
              v-for="(item, index) in results"
              :key="item.id"
              class="result-item"
              :class="{ active: index === selectedIndex }"
              @mouseenter="setSelectedIndex(index)"
              @click="locateByMouse(item)"
            >
              <div class="main-line">
                <span class="title"
                  ><PlaylistSearchText :value="item.title || item.fileName" :query="queryTokens"
                /></span>
                <span class="meta"
                  ><PlaylistSearchText :value="item.artist || '-'" :query="queryTokens"
                /></span>
                <span class="meta"
                  ><PlaylistSearchText :value="item.album || '-'" :query="queryTokens"
                /></span>
              </div>
              <div class="sub-line">
                <div class="playlist-location">
                  <span class="library-chip"
                    ><PlaylistSearchText
                      :value="getLibraryLabel(item.libraryName)"
                      :query="queryTokens"
                  /></span>
                  <span class="path"
                    ><PlaylistSearchText :value="getSongListPathText(item)" :query="queryTokens"
                  /></span>
                </div>
                <button
                  type="button"
                  class="play-btn"
                  @keydown.enter.stop.prevent="playResult(item)"
                  @click.stop="playResult(item)"
                >
                  {{ t('search.globalSongPlayNow') }}
                </button>
              </div>
              <div class="extra-line">
                <span v-if="getMetaLineText(item)" class="meta-pack"
                  ><PlaylistSearchText :value="getMetaLineText(item)" :query="queryTokens"
                /></span>
                <BubbleBoxTrigger
                  tag="span"
                  class="file-path"
                  :title="item.filePath"
                  only-when-overflow
                  :max-width="640"
                >
                  <PlaylistSearchText :value="item.filePath" :query="queryTokens" />
                </BubbleBoxTrigger>
              </div>
            </div>
          </div>
        </OverlayScrollbarsComponent>
      </div>
      <div class="dialog-footer" @keydown.enter.exact.stop>
        <div v-if="actionFeedback" class="action-feedback">{{ actionFeedback }}</div>
        <button type="button" class="button button--primary" @click="locateSelected()">
          {{ t('search.globalSongLocateNow') }} <kbd>Enter</kbd>
        </button>
        <button type="button" class="button" @click="playSelected()">
          {{ t('search.globalSongPlayNow') }} <kbd>{{ playShortcut }}</kbd>
        </button>
        <button type="button" class="button search-cancel" @click="closeDialog()">
          {{ t('common.cancel') }} <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.search-bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}

.search-input {
  width: 100%;
  height: 34px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background-color: var(--bg-elev);
  color: var(--text);
  box-sizing: border-box;
  padding: 0 10px;
  outline: none;

  &:focus {
    border-color: var(--accent);
  }
}

.result-panel {
  flex: 1;
  min-height: 0;
  padding: 10px 16px;
  overflow: hidden;
}

.result-placeholder {
  gap: 8px;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-weak);
  font-size: 13px;
}

.result-list {
  height: 100%;
}

.result-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 6px;
}

.result-item {
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background-color: var(--bg-elev);
  cursor: pointer;

  &:hover,
  &.active {
    border-color: var(--accent);
    background-color: var(--hover);
  }
}

.main-line {
  display: grid;
  grid-template-columns: minmax(220px, 2fr) minmax(120px, 1fr) minmax(120px, 1fr);
  gap: 10px;
  min-width: 0;
}

.title,
.meta,
.path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.title {
  font-size: 13px;
  color: var(--text);
}

.meta {
  font-size: 12px;
  color: var(--text-weak);
}

.sub-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.playlist-location {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.library-chip {
  height: 20px;
  line-height: 20px;
  padding: 0 8px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background-color: var(--bg);
  color: var(--text-weak);
  font-size: 11px;
  flex: 0 0 auto;
}

.extra-line {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.meta-pack {
  font-size: 11px;
  color: var(--text-weak);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-path {
  font-size: 11px;
  color: var(--text-weak);
  opacity: 0.9;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.path {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-weak);
}

.play-btn {
  height: 24px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background-color: var(--bg);
  color: var(--text);
  padding: 0 10px;
  cursor: pointer;

  &:hover {
    background-color: var(--accent);
    color: #ffffff;
  }
}

.action-feedback {
  margin-right: auto;
  font-size: 12px;
  color: var(--text-weak);
}

.dialog-footer {
  align-items: center;

  kbd {
    margin-inline-start: 4px;
    font: inherit;
    font-size: 11px;
  }

  .button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .search-cancel {
    background: transparent;
    color: var(--text-weak);

    &:hover {
      color: var(--text);
      background: var(--hover);
    }
  }
}
</style>
