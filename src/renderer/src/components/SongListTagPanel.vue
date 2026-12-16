<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch
} from 'vue'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { getSavedFilterTrackKey } from '@renderer/stores/savedSongFilters'
import SongListViewport from '@renderer/pages/modules/songsArea/SongListViewport.vue'
import SingleCheckbox from './singleCheckbox.vue'
import settingsIcon from '@renderer/assets/setting.svg?asset'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import {
  editTag,
  formatTagError,
  openPlayerTags,
  playerTagCatalog,
  readPlayerTags,
  runTagAction,
  tagBusy,
  tagDialog,
  tagRevision,
  readTagSelection,
  setTagSelection,
  tagPanelOpen as open,
  showTagPanel
} from '@renderer/composables/playerTags'
import type { PlayerTagSelection } from '@shared/playerTags'
import type { ISongInfo } from 'src/types/globals'

import CommentTagImportDialog from './CommentTagImportDialog.vue'

const { playerSong } = defineProps<{ playerSong?: ISongInfo }>()
const emit = defineEmits<{ reveal: [] }>()
const importPaths = shallowRef<string[]>()
const runtime = useRuntimeStore()
const gearStyle = { maskImage: `url("${settingsIcon}")` }
const selection = shallowRef<PlayerTagSelection>()
const writes = ref(0)
const error = ref('')
const newTagName = ref('')
const newTagError = ref('')
const quickTagInput = useTemplateRef<HTMLInputElement>('quickTagInput')
const loading = ref(false)
const reload = ref(0)
const pane = computed(
  () =>
    runtime.songsAreaPanels.panes[
      runtime.songsAreaPanels.splitEnabled ? runtime.songsAreaPanels.activePane : 'single'
    ]
)
const selected = computed(() => {
  const keys = new Set(pane.value.selectedSongFilePath)
  if (!keys.size) return []
  return pane.value.songInfoArr.filter((song) => keys.has(getSavedFilterTrackKey(song)))
})
const singleTrack = computed(() => (selected.value.length === 1 ? selected.value[0] : playerSong))
const playerFilePath = computed(() => {
  const path = playerSong?.neteaseLocalPath || playerSong?.filePath || ''
  return /^(?:[a-z]:[/\\]|\\\\|\/)/i.test(path) ? path : ''
})
const paths = computed<string[]>((previous) => {
  const next = playerFilePath.value
    ? [playerFilePath.value]
    : [...new Set(selected.value.map((song) => song.filePath))]
  return previous?.length === next.length && next.every((path, i) => path === previous[i])
    ? previous
    : next
})
const trackName = computed(() => singleTrack.value?.title || singleTrack.value?.fileName || '')
const counts = computed(() => {
  const result = new Map<string, number>()
  for (const track of selection.value?.tracks ?? []) {
    for (const id of track.selected) result.set(id, (result.get(id) ?? 0) + 1)
  }
  return result
})
function checked(id: string) {
  const total = selection.value?.tracks.length ?? 0
  return total > 0 && counts.value.get(id) === total
}
let loadedPaths: string[] | undefined
function displaySelection(view: PlayerTagSelection, files: string[]) {
  loadedPaths = files
  selection.value = view
  playerTagCatalog.value = view.tags
}
const groups = computed(() => {
  const result = new Map<string, typeof playerTagCatalog.value>()
  for (const tag of playerTagCatalog.value.filter((tag) => tag.pinned)) {
    const name = tag.category || t('myTags.local')
    if (!result.has(name)) result.set(name, [])
    result.get(name)!.push(tag)
  }
  return result
})
let preserveErrorOnNextWatch = false
watch(
  [paths, open, tagRevision, reload],
  async ([files, expanded], _, onCleanup) => {
    let current = true
    onCleanup(() => {
      current = false
    })
    if (preserveErrorOnNextWatch) {
      preserveErrorOnNextWatch = false
    } else {
      error.value = ''
    }
    loading.value = expanded
    if (!expanded && (!files.length || playerTagCatalog.value.length)) return
    try {
      if (!expanded) {
        await readPlayerTags()
        return
      }
      const view = await readTagSelection(files)
      if (current) displaySelection(view, files)
    } catch (e) {
      if (current) {
        selection.value = undefined
        error.value = formatTagError(e)
      }
    } finally {
      if (current) loading.value = false
    }
  },
  { immediate: true }
)

async function createLocalTag() {
  const name = newTagName.value.trim()
  if (!name) return
  await runTagAction(async () => {
    await editTag({ kind: 'add', name })
    newTagName.value = ''
  }, newTagError)
  await nextTick()
  if (typeof document !== 'undefined' && document.activeElement === document.body) {
    quickTagInput.value?.focus({ preventScroll: true })
  }
}
async function apply(id: string, enabled?: boolean, fromShortcut = false) {
  const files = paths.value
  if (!files.length) return
  const focusedCheckboxId =
    !fromShortcut &&
    typeof document !== 'undefined' &&
    typeof HTMLInputElement !== 'undefined' &&
    document.activeElement instanceof HTMLInputElement &&
    document.activeElement.type === 'checkbox'
      ? document.activeElement.id
      : ''
  const targets =
    loadedPaths === files && selection.value
      ? selection.value.tracks.map(({ filePath, hash }) => ({ filePath, hash }))
      : files.map((filePath) => ({ filePath }))
  writes.value++
  error.value = ''
  try {
    const result = await setTagSelection(targets, id, enabled)
    if (files === paths.value && open.value) displaySelection(result, files)
    if (fromShortcut && !open.value) {
      const tag =
        result.tags.find((item) => item.id === id) ||
        playerTagCatalog.value.find((item) => item.id === id)
      const matchedCount = result.tracks.filter((track) => track.selected.includes(id)).length
      const applied =
        enabled !== undefined
          ? enabled
          : result.tracks.length > 0 && matchedCount === result.tracks.length
      if (tag) {
        emitter.emit('songsArea/clipboardHint', {
          message: t(applied ? 'myTags.shortcutAdded' : 'myTags.shortcutRemoved', {
            n: targets.length,
            name: tag.name
          })
        })
      }
    }
  } catch (e) {
    if (!open.value) {
      preserveErrorOnNextWatch = true
      showTagPanel(true)
      emit('reveal')
    }
    error.value = formatTagError(e)
  } finally {
    writes.value--
    if (focusedCheckboxId && writes.value === 0 && typeof document !== 'undefined') {
      await nextTick()
      if (document.activeElement === document.body) {
        const checkbox = document.getElementById(focusedCheckboxId)
        if (
          typeof HTMLInputElement !== 'undefined' &&
          checkbox instanceof HTMLInputElement &&
          !checkbox.disabled
        ) {
          checkbox.focus({ preventScroll: true })
        }
      }
    }
  }
}
function onKey(e: KeyboardEvent) {
  if (
    writes.value > 0 ||
    !pane.value.selectedSongFilePath.length ||
    !paths.value.length ||
    tagDialog.value ||
    runtime.confirmShow ||
    importPaths.value ||
    runtime.focusArea !== 'songsArea' ||
    runtime.hotkeysScopesHeap.at(-1) !== 'windowGlobal' ||
    e.repeat ||
    e.isComposing ||
    e.defaultPrevented ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.shiftKey ||
    (e.target instanceof Element &&
      e.target.closest(
        'input:not([type=checkbox]),textarea,select,[contenteditable=true],[role=textbox],dialog'
      ))
  )
    return
  const tag = playerTagCatalog.value.find((tag) => tag.key && e.code === 'Key' + tag.key)
  if (!tag || document.querySelector('.dialog-visible')) return
  e.preventDefault()
  e.stopImmediatePropagation()
  void apply(tag.id, undefined, true)
}
onMounted(() => window.addEventListener('keydown', onKey, true))
onUnmounted(() => window.removeEventListener('keydown', onKey, true))
</script>
<template>
  <div v-show="open" id="song-list-tags-body" class="panel-body unselectable">
    <SongListViewport class="tag-scroll" horizontal-overflow="hidden">
      <div class="track-details">
        <div v-if="singleTrack" class="track-identity">
          <h3>{{ trackName || '—' }}</h3>
          <p v-if="singleTrack.artist">{{ singleTrack.artist }}</p>
        </div>
        <div v-else-if="selected.length" class="track-identity">
          <h3>{{ t('myTags.selectedCount', { n: selected.length }) }}</h3>
        </div>
        <p v-else class="empty">{{ t('myTags.selectTracks') }}</p>
        <p v-if="playerSong && !playerFilePath" class="empty">{{ t('myTags.localAudioNeeded') }}</p>
        <form class="quick-tag-form" @submit.prevent="createLocalTag">
          <input
            ref="quickTagInput"
            v-model="newTagName"
            type="text"
            maxlength="64"
            :readonly="tagBusy"
            :placeholder="t('myTags.new')"
            :aria-label="t('myTags.new')"
          />
          <button
            type="submit"
            class="button button--compact button--primary"
            :disabled="tagBusy || !newTagName.trim()"
          >
            {{ t('myTags.add') }}
          </button>
          <p v-if="newTagError" role="alert">{{ newTagError }}</p>
        </form>
        <p v-if="loading && !selection" class="empty" role="status">{{ t('common.loading') }}</p>
        <p v-else-if="!loading && !groups.size && !error" class="empty">
          {{ t('myTags.noPinned') }}
        </p>
        <div v-if="error" class="tag-error">
          <p role="alert">{{ error }}</p>
          <button v-if="!selection" type="button" class="button button--compact" @click="reload++">
            {{ t('common.retry') }}
          </button>
        </div>
        <section
          v-for="[category, tags] in groups"
          :key="category"
          :class="{ 'is-refreshing': loading && !!selection }"
        >
          <h4 class="section-title">{{ category }}</h4>
          <div class="tag-list">
            <SingleCheckbox
              v-for="tag in tags"
              :key="tag.id"
              class="tag-row"
              :model-value="checked(tag.id)"
              :indeterminate="counts.has(tag.id) && !checked(tag.id)"
              :disabled="
                !selection?.tracks.length || writes > 0 || (loading && loadedPaths !== paths)
              "
              :aria-label="tag.name"
              @change="apply(tag.id, !checked(tag.id))"
            >
              <bubbleBoxTrigger tag="span" class="name" :title="tag.name" only-when-overflow>{{
                tag.name
              }}</bubbleBoxTrigger>
              <bubbleBoxTrigger
                v-if="(selection?.tracks.length ?? 0) > 1 && counts.has(tag.id) && !checked(tag.id)"
                tag="span"
                class="tag-partial-count"
                :title="
                  t('myTags.partialCountHint', {
                    matched: counts.get(tag.id) ?? 0,
                    total: selection?.tracks.length ?? 0
                  })
                "
              >
                {{ counts.get(tag.id) }}/{{ selection?.tracks.length }}
              </bubbleBoxTrigger>
              <kbd v-if="tag.key">{{ tag.key }}</kbd>
            </SingleCheckbox>
          </div>
        </section>
      </div>
    </SongListViewport>
    <footer class="tag-actions">
      <button
        type="button"
        class="tag-action"
        :disabled="!paths.length"
        @click="importPaths = [...paths]"
      >
        {{ t('myTags.fromComments') }}
      </button>
      <button type="button" class="tag-action" @click="openPlayerTags()">
        <span class="gear" :style="gearStyle" aria-hidden="true" />
        <span>{{ t('myTags.manage') }}</span>
        <span class="chevron" aria-hidden="true" />
      </button>
      <small class="save-status">{{ t('myTags.savedLocally') }}</small>
    </footer>
  </div>
  <CommentTagImportDialog
    v-if="importPaths"
    :paths="importPaths"
    @close="importPaths = undefined"
  />
</template>
<style scoped lang="scss">
@use './SongListDetailsPanel.scss';

.panel-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.tag-scroll {
  flex: 1 1 0;
  min-height: 0;
}

.quick-tag-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
}
.quick-tag-form input {
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
}
.quick-tag-form input::placeholder {
  color: var(--text-weak);
}
.quick-tag-form input:focus {
  border-color: var(--accent);
}
.quick-tag-form .button {
  height: 28px;
  line-height: 28px;
}
.quick-tag-form p {
  grid-column: 1 / -1;
  margin: 0;
}

.tag-list {
  border-top: 1px solid var(--divider);
}
.tag-row {
  box-sizing: border-box;
  display: flex;
  min-height: 26px;
  padding-inline: 4px;

  &:nth-child(even) {
    background: color-mix(in srgb, var(--text) 3%, transparent);
  }

  &:not(.is-disabled):hover {
    background: var(--hover);
  }
}
.tag-row :deep(.text) {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: stretch;
}
.tag-row :deep(.checkBox),
.tag-row :deep(.box) {
  width: 12px;
  height: 12px;
}
.tag-row :deep(.box::after) {
  width: 7px;
  height: 4px;
  top: 2px;
  left: 2px;
}
.tag-row :deep(input:indeterminate + .box::after) {
  left: 2px;
  top: 5px;
  width: 8px;
  height: 0;
}
.name {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tag-partial-count {
  flex: none;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text-weak);
  font-size: 11px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
}
section.is-refreshing {
  opacity: 0.72;
  transition: opacity 0.12s ease;
}
kbd {
  flex: none;
  min-width: 1ch;
  padding: 0 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text-weak);
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}
.tag-actions {
  flex: none;
  display: grid;
  gap: 4px;
  padding: 8px 10px;
  border-top: 1px solid var(--divider);
  background: var(--bg-chrome);
}
.tag-action {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 3px 7px;
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
  background: var(--vscode-btn-bg, var(--bg-elev));
  color: var(--text);
  font: inherit;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;

  &:hover:enabled {
    background: var(--vscode-btn-hover, var(--hover));
    border-color: var(--border-strong, var(--border));
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}
button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.chevron {
  flex: none;
  width: 6px;
  height: 6px;
  margin-inline: auto 2px;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: rotate(-45deg);
  color: var(--text-weak);
}
.gear {
  width: 14px;
  height: 14px;
  flex: none;
  background-color: currentColor;
  mask-size: contain;
  mask-repeat: no-repeat;
  mask-position: center;
}
.save-status {
  padding: 0 2px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--text-weak);
  overflow-wrap: anywhere;
}
[role='alert'] {
  color: var(--danger-text);
  user-select: text;
}
.tag-error p {
  margin: 0 0 6px;
}
</style>
