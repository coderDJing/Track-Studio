<script setup lang="ts">
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import BubbleBoxTrigger from './bubbleBoxTrigger.vue'
import PlaylistSearchClearButton from './PlaylistSearchClearButton.vue'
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

const playShortcut = window.electron.process.platform === 'darwin' ? '⌘ Enter' : 'Ctrl+Enter'
const keyword = ref('')
const loading = ref(false)
const queryFailed = ref(false)
const resultNotice = ref('')
const checkingTarget = ref(false)
const matchedCount = ref(0)
let actionSequence = 0
const closing = ref(false)
const retryCount = ref(0)
const results = ref<GlobalSongSearchDialogItem[]>([])
const selectedIndex = ref(0)
let selectionSource: 'keyboard' | 'pointer' = 'keyboard'
let lastPointerPos: { x: number; y: number } | null = null
const inputRef = ref<HTMLInputElement | null>(null)
const resultRows = ref<HTMLElement | null>(null)
const resultListRef = ref<InstanceType<typeof OverlayScrollbarsComponent> | null>(null)
const shell = ref<HTMLElement | null>(null)

const { dialogVisible, closeWithAnimation } = useDialogTransition()

const closeDialog = () => {
  if (closing.value) return
  closing.value = true
  actionSequence++
  closeWithAnimation(() => emits('cancel'))
}

if (!props.embedded) {
  useConfirmDialogPresence()
}
const focusTrap = props.embedded
  ? undefined
  : useScopedDialogFocus(shell, closeDialog, { focusShell: false })
const scope = focusTrap?.titleId ?? uuidV4()
useSearchFocusTarget({
  getInput: () => inputRef.value,
  scope,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})
const resultHeadingId = `${scope}-results`

const selectedItem = computed(() => {
  const index = selectedIndex.value
  if (index < 0 || index >= results.value.length) return null
  return results.value[index] || null
})

const placeholder = computed(() => {
  if (loading.value) return t('common.loading')
  if (queryFailed.value) return t('search.globalSongQueryFailed')
  return keyword.value.trim() ? t('search.globalSongNoResults') : t('search.globalSongEmptyHint')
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

const handleDialogEscape = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  closeDialog()
}

const focusInput = () => {
  if (props.embedded) return
  nextTick(() => {
    inputRef.value?.focus()
    inputRef.value?.select()
  })
}

const clearKeyword = () => {
  keyword.value = ''
  inputRef.value?.focus({ preventScroll: true })
}

const keepFocusInDialog = () => {
  if (props.embedded) return
  nextTick(() => {
    const active = typeof document !== 'undefined' ? document.activeElement : null
    if (!active || !shell.value?.contains(active)) {
      ;(inputRef.value ?? shell.value)?.focus({ preventScroll: true })
    }
  })
}

const keepSelectionVisible = () => {
  nextTick(() => {
    const host = resultListRef.value?.osInstance()?.elements().viewport
    if (!host) return
    const active = host.querySelector<HTMLElement>('.result-item.active')
    if (!active) return
    scrollIntoContainerView(active, host)
  })
}

watch(
  [() => keyword.value.trim(), retryCount],
  ([query], _previous, onCleanup) => {
    actionSequence++
    checkingTarget.value = false
    results.value = []
    matchedCount.value = 0
    selectedIndex.value = 0
    queryFailed.value = false
    resultNotice.value = ''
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
        if (Array.isArray(response?.items)) {
          results.value = response.items
          matchedCount.value =
            typeof response.matchedCount === 'number'
              ? response.matchedCount
              : response.items.length
        } else {
          queryFailed.value = true
        }
      } catch {
        if (active) queryFailed.value = true
      } finally {
        if (active) {
          loading.value = false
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
    if (selectionSource === 'keyboard') keepSelectionVisible()
  }
)

watch(
  () => results.value.length,
  (size) => {
    if (!size) return
    selectionSource = 'keyboard'
    keepSelectionVisible()
  }
)

const moveSelection = (delta: number) => {
  if (!results.value.length) return
  selectionSource = 'keyboard'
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

function focusAdjacentPlayButton(delta: number) {
  moveSelection(delta)
  resultRows.value?.querySelectorAll<HTMLButtonElement>('.play-btn')[selectedIndex.value]?.focus({
    preventScroll: true
  })
}

const activateResult = async (
  item: GlobalSongSearchDialogItem | null,
  action: 'locate' | 'play'
) => {
  if (!item || closing.value || checkingTarget.value || loading.value) return
  const attempt = ++actionSequence
  checkingTarget.value = true
  resultNotice.value = ''
  if (!props.embedded) {
    shell.value?.focus({ preventScroll: true })
  }
  try {
    const exists = await window.electron.ipcRenderer.invoke('song-search:validate-target', {
      songListUUID: item.songListUUID,
      filePath: item.filePath,
      libraryName: item.libraryName
    })
    if (attempt !== actionSequence) return
    if (exists !== true) {
      const previousIndex = results.value.indexOf(item)
      results.value = results.value.filter((result) => result !== item)
      matchedCount.value = Math.max(0, matchedCount.value - 1)
      if (previousIndex >= 0 && previousIndex < selectedIndex.value) selectedIndex.value--
      selectedIndex.value = Math.max(0, Math.min(selectedIndex.value, results.value.length - 1))
      resultNotice.value = t('search.globalSongTargetMissing')
      inputRef.value?.focus()
      return
    }
    closing.value = true
    closeWithAnimation(() => {
      if (action === 'locate') emits('locate', item)
      else emits('play', item)
    })
  } catch {
    if (attempt === actionSequence) {
      resultNotice.value = t('search.globalSongTargetCheckFailed')
      inputRef.value?.focus()
    }
  } finally {
    if (attempt === actionSequence && !closing.value) {
      checkingTarget.value = false
      keepFocusInDialog()
    }
  }
}

const locateSelected = () => activateResult(selectedItem.value, 'locate')
const playSelected = () => activateResult(selectedItem.value, 'play')
const locateByMouse = (item: GlobalSongSearchDialogItem) => activateResult(item, 'locate')
const playResult = (item: GlobalSongSearchDialogItem) => activateResult(item, 'play')

const selectHoveredRow = (index: number, event?: MouseEvent) => {
  if (resultRows.value?.contains(document.activeElement)) return
  if (event) {
    if (
      lastPointerPos &&
      lastPointerPos.x === event.clientX &&
      lastPointerPos.y === event.clientY
    ) {
      return
    }
    lastPointerPos = { x: event.clientX, y: event.clientY }
  }
  selectionSource = 'pointer'
  selectedIndex.value = index
}

const handleInputKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation?.()
    moveSelection(-1)
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation?.()
    moveSelection(1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation?.()
    if (event.repeat) return
    if (event.ctrlKey || event.metaKey) {
      playSelected()
      return
    }
    locateSelected()
    return
  }
}

const handleShellKeydown = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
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
  if (event.key === 'Enter' && !event.repeat) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      playSelected()
      return
    }
    if (event.target === shell.value) {
      event.preventDefault()
      locateSelected()
    }
  }
}

onMounted(() => {
  if (props.embedded) {
    utils.setHotkeysScpoe(scope)
  } else {
    hotkeys('esc', scope, (event) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return false
      event.preventDefault()
      closeDialog()
      return false
    })
  }
  focusInput()
  void window.electron.ipcRenderer.invoke('song-search:warmup').catch(() => {})
})

onUnmounted(() => {
  actionSequence++
  if (props.embedded) {
    utils.delHotkeysScope(scope)
  }
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="keepFocusInDialog"
  >
    <div
      ref="shell"
      :inert="closing"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      tabindex="-1"
      @keydown.tab.capture="focusTrap?.keepTabInDialog($event)"
      @keydown.esc="handleDialogEscape"
      @keydown="handleShellKeydown"
      :aria-modal="!embedded"
      :aria-labelledby="scope"
      style="width: 820px; height: 560px; display: flex; flex-direction: column"
    >
      <div class="dialog-title dialog-header">
        <span :id="scope">{{ t('menu.globalSongSearch') }}</span>
      </div>
      <div class="search-bar">
        <div class="search-input-wrap">
          <input
            ref="inputRef"
            v-model="keyword"
            class="search-input"
            :class="{ 'has-clear': !!keyword }"
            type="search"
            :aria-label="t('menu.globalSongSearch')"
            :aria-controls="resultHeadingId"
            :placeholder="t('search.globalSongPlaceholder')"
            @keydown="handleInputKeydown"
          />
          <PlaylistSearchClearButton v-if="keyword" @clear="clearKeyword" />
        </div>
      </div>
      <p v-if="resultNotice" class="result-notice" role="alert">{{ resultNotice }}</p>
      <p v-else-if="checkingTarget" class="result-notice" role="status">
        {{ t('search.globalSongCheckingTarget') }}
      </p>
      <p
        v-else-if="matchedCount > results.length && results.length"
        class="result-notice"
        role="status"
      >
        {{ t('search.globalSongLimitedResults', { shown: results.length, total: matchedCount }) }}
      </p>
      <div :id="resultHeadingId" class="result-panel" :aria-busy="loading">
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
          <div
            ref="resultRows"
            class="result-rows"
            @keydown.up.stop.prevent="focusAdjacentPlayButton(-1)"
            @keydown.down.stop.prevent="focusAdjacentPlayButton(1)"
          >
            <div
              v-for="(item, index) in results"
              :key="item.id"
              class="result-item"
              :class="{ active: index === selectedIndex }"
              @mousemove="selectHoveredRow(index, $event)"
              @click="locateByMouse(item)"
            >
              <div class="main-line">
                <BubbleBoxTrigger
                  tag="span"
                  :title="item.title || item.fileName"
                  only-when-overflow
                  class="title"
                  ><PlaylistSearchText :value="item.title || item.fileName" :query="queryTokens"
                /></BubbleBoxTrigger>
                <BubbleBoxTrigger
                  tag="span"
                  :title="item.artist || '-'"
                  only-when-overflow
                  class="meta"
                  ><PlaylistSearchText :value="item.artist || '-'" :query="queryTokens"
                /></BubbleBoxTrigger>
                <BubbleBoxTrigger
                  tag="span"
                  :title="item.album || '-'"
                  only-when-overflow
                  class="meta"
                  ><PlaylistSearchText :value="item.album || '-'" :query="queryTokens"
                /></BubbleBoxTrigger>
              </div>
              <div class="sub-line">
                <div class="playlist-location">
                  <span class="library-chip"
                    ><PlaylistSearchText
                      :value="getLibraryLabel(item.libraryName)"
                      :query="queryTokens"
                  /></span>
                  <BubbleBoxTrigger
                    tag="span"
                    :title="getSongListPathText(item)"
                    only-when-overflow
                    class="path"
                    ><PlaylistSearchText :value="getSongListPathText(item)" :query="queryTokens"
                  /></BubbleBoxTrigger>
                </div>
                <button
                  type="button"
                  class="play-btn"
                  :aria-label="
                    t('search.globalSongPlayTrack', { track: item.title || item.fileName })
                  "
                  @focus="selectedIndex = index"
                  :aria-disabled="checkingTarget"
                  :tabindex="index === selectedIndex ? 0 : -1"
                  @keydown.enter.stop.prevent="!$event.repeat && playResult(item)"
                  @click.stop="playResult(item)"
                >
                  {{ t('search.globalSongPlayNow') }}
                </button>
              </div>
              <div class="extra-line">
                <BubbleBoxTrigger
                  tag="span"
                  :title="getMetaLineText(item)"
                  only-when-overflow
                  v-if="getMetaLineText(item)"
                  class="meta-pack"
                  ><PlaylistSearchText :value="getMetaLineText(item)" :query="queryTokens"
                /></BubbleBoxTrigger>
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
        <BubbleBoxTrigger tag="span" :title="selectedItem ? '' : placeholder">
          <button
            type="button"
            class="button button--primary"
            :disabled="!selectedItem || checkingTarget"
            @click="locateSelected()"
          >
            {{ t('search.globalSongLocateNow') }} <kbd>Enter</kbd>
          </button>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger tag="span" :title="selectedItem ? '' : placeholder">
          <button
            type="button"
            class="button"
            :disabled="!selectedItem || checkingTarget"
            @click="playSelected()"
          >
            {{ t('search.globalSongPlayNow') }} <kbd>{{ playShortcut }}</kbd>
          </button>
        </BubbleBoxTrigger>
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

.search-input-wrap {
  position: relative;
  width: 100%;
  min-width: 0;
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

  &.has-clear {
    padding-right: 32px;
  }

  &::-webkit-search-cancel-button {
    appearance: none;
  }

  &:focus {
    border-color: var(--accent);
  }
}

.result-notice {
  color: var(--text-weak);
  font-size: 12px;
  margin: 8px 16px 0;

  &[role='alert'] {
    color: var(--warning-text);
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
  container-type: inline-size;
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background-color: var(--bg-elev);
  cursor: pointer;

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

@container (max-width: 480px) {
  .main-line {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 3px 10px;
  }

  .title {
    grid-column: 1 / -1;
  }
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
    background-color: var(--hover);
    border-color: var(--accent);
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
}

.dialog-footer {
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;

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
