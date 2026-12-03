<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { getSavedFilterTrackKey } from '@renderer/stores/savedSongFilters'
import SingleCheckbox from './singleCheckbox.vue'
import settingsIcon from '@renderer/assets/setting.svg?asset'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import {
  editTag,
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

import CommentTagImportDialog from './CommentTagImportDialog.vue'

const importPaths = shallowRef<string[]>()
const runtime = useRuntimeStore()
const gearStyle = { maskImage: `url("${settingsIcon}")` }
const panel = ref<HTMLElement>()
const selection = shallowRef<PlayerTagSelection>()
const writes = ref(0)
const error = ref('')
const newTagName = ref('')
const newTagError = ref('')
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
const paths = computed<string[]>((previous) => {
  const next = [...new Set(selected.value.map((song) => song.filePath))]
  return previous?.length === next.length && next.every((path, i) => path === previous[i])
    ? previous
    : next
})
const trackName = computed(() => selected.value[0]?.title || selected.value[0]?.fileName || '')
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
watch(
  [paths, open, tagRevision, reload],
  async ([files, expanded], _, onCleanup) => {
    let current = true
    onCleanup(() => {
      current = false
    })
    selection.value = undefined
    error.value = ''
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
      if (current) error.value = String(e)
    } finally {
      if (current) loading.value = false
    }
  },
  { immediate: true }
)

async function setOpen(value: boolean) {
  showTagPanel(value)
  await nextTick()
  panel.value?.querySelector<HTMLButtonElement>('.toggle')?.focus({ preventScroll: true })
}
function createLocalTag() {
  const name = newTagName.value.trim()
  if (!name) return
  void runTagAction(async () => {
    await editTag({ kind: 'add', name })
    newTagName.value = ''
  }, newTagError)
}
async function apply(id: string, enabled?: boolean) {
  const files = paths.value
  if (!files.length) return
  const targets =
    loadedPaths === files && selection.value
      ? selection.value.tracks.map(({ filePath, hash }) => ({ filePath, hash }))
      : files.map((filePath) => ({ filePath }))
  writes.value++
  error.value = ''
  try {
    const result = await setTagSelection(targets, id, enabled)
    if (files === paths.value && open.value) displaySelection(result, files)
  } catch (e) {
    if (!open.value) {
      await setOpen(true)
    }
    error.value = String(e)
  } finally {
    writes.value--
  }
}
function onKey(e: KeyboardEvent) {
  if (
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
  void apply(tag.id)
}
onMounted(() => window.addEventListener('keydown', onKey, true))
onUnmounted(() => window.removeEventListener('keydown', onKey, true))
</script>
<template>
  <aside
    ref="panel"
    class="tags-panel unselectable"
    :class="{ expanded: open }"
    data-native-space-activation
    :aria-label="t('myTags.title')"
  >
    <header :class="open ? 'songs-pane-header' : 'rail'">
      <span v-if="open" class="songs-pane-header__title-group">
        <span class="songs-pane-header__title">{{ t('myTags.title') }}</span>
      </span>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="toggle"
        :class="open ? 'songs-pane-header__button' : 'rail-button'"
        :aria-expanded="open"
        aria-controls="song-list-tags-body"
        :title="t(open ? 'myTags.collapse' : 'myTags.expand')"
        :aria-label="t(open ? 'myTags.collapse' : 'myTags.expand')"
        @click="setOpen(!open)"
      >
        <span v-if="open" class="chevron" aria-hidden="true" />
        <svg
          v-else
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.25"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M2 2h5.5L14 8.5 8.5 14 2 7.5V2Z" />
          <circle cx="5" cy="5" r=".75" fill="currentColor" stroke="none" />
        </svg>
      </bubbleBoxTrigger>
    </header>
    <div v-show="open" id="song-list-tags-body" class="panel-body">
      <div class="song">
        <template v-if="selected.length === 1">
          <span class="context-label">{{ t('myTags.selectedTrack') }}</span>
          <bubbleBoxTrigger class="track-name" :title="trackName" only-when-overflow>{{
            trackName
          }}</bubbleBoxTrigger>
        </template>
        <span v-else-if="selected.length" class="track-name">{{
          t('myTags.selectedCount', { n: selected.length })
        }}</span>
        <span v-else class="empty">{{ t('myTags.selectTracks') }}</span>
      </div>
      <form class="quick-tag-form" @submit.prevent="createLocalTag">
        <input
          v-model="newTagName"
          type="text"
          maxlength="64"
          :readonly="tagBusy"
          :placeholder="t('myTags.new')"
          :aria-label="t('myTags.new')"
        />
        <button
          type="submit"
          class="button button--compact"
          :disabled="tagBusy || !newTagName.trim()"
        >
          {{ t('myTags.add') }}
        </button>
        <p v-if="newTagError" role="alert">{{ newTagError }}</p>
      </form>
      <div class="groups">
        <section v-for="[category, tags] in groups" :key="category">
          <h3>{{ category }}</h3>
          <SingleCheckbox
            v-for="tag in tags"
            :key="tag.id + (error || '')"
            class="tag-row"
            :model-value="checked(tag.id)"
            :indeterminate="counts.has(tag.id) && !checked(tag.id)"
            :disabled="!selection?.tracks.length || writes > 0"
            :aria-label="tag.name"
            @change="apply(tag.id, !checked(tag.id))"
          >
            <bubbleBoxTrigger tag="span" class="name" :title="tag.name" only-when-overflow>{{
              tag.name
            }}</bubbleBoxTrigger>
            <kbd v-if="tag.key">{{ tag.key }}</kbd>
          </SingleCheckbox>
        </section>
        <p v-if="loading" class="empty" role="status">{{ t('common.loading') }}</p>
        <p v-else-if="!groups.size && !error" class="empty">{{ t('myTags.noPinned') }}</p>
        <div v-if="error" class="tag-error">
          <p role="alert">{{ error }}</p>
          <button v-if="!selection" type="button" class="button button--compact" @click="reload++">
            {{ t('common.retry') }}
          </button>
        </div>
      </div>
      <footer>
        <button
          type="button"
          class="manage"
          :disabled="!paths.length"
          @click="importPaths = [...paths]"
        >
          {{ t('myTags.fromComments') }}
        </button>
        <small class="save-status">{{ t('myTags.savedLocally') }}</small>
        <button type="button" class="manage" @click="openPlayerTags()">
          <span class="gear" :style="gearStyle" aria-hidden="true" />
          <span>{{ t('myTags.manage') }}</span>
          <span class="chevron" aria-hidden="true" />
        </button>
      </footer>
    </div>
  </aside>
  <CommentTagImportDialog
    v-if="importPaths"
    :paths="importPaths"
    @close="importPaths = undefined"
  />
</template>
<style scoped lang="scss">
@use '../pages/modules/songsArea/SongListPaneChrome.scss';

.tags-panel {
  box-sizing: border-box;
  flex: 0 0 28px;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--text);
  border-inline-start: 1px solid var(--divider);
  font-size: 12px;
}
.tags-panel.expanded {
  flex-basis: clamp(170px, 18%, 248px);
}
.songs-pane-header {
  margin-top: 1px;
}
.rail {
  display: flex;
  justify-content: center;
  padding: 4px 0;
}
.rail-button,
.manage {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.rail-button {
  width: 24px;
  height: 24px;
  justify-content: center;
  padding: 0;
}
.rail-button:hover,
.manage:hover:enabled,
.tag-row:not(.is-disabled):hover {
  background: var(--hover);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.chevron {
  width: 6px;
  height: 6px;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: rotate(-45deg);
}
.panel-body,
.groups {
  min-height: 0;
  flex: 1;
}
.panel-body {
  display: flex;
  flex-direction: column;
}
.song {
  padding: 8px 10px;
  min-width: 0;
  border-bottom: 1px solid var(--divider);
}
.quick-tag-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  padding: 8px 10px 2px;
}
.quick-tag-form input {
  min-width: 0;
  height: 26px;
  box-sizing: border-box;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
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
.quick-tag-form p {
  grid-column: 1 / -1;
  margin: 0;
}
.context-label,
h3,
.empty,
kbd {
  color: var(--text-weak);
}
.track-name,
.name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.track-name {
  margin-top: 3px;
  font-size: 13px;
  font-weight: 500;
}
.groups {
  overflow: auto;
  padding: 6px;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
}
section + section {
  margin-top: 8px;
}
h3 {
  overflow-wrap: anywhere;
  margin: 0;
  padding: 3px 4px;
  font-size: 12px;
  font-weight: 500;
}
.tag-row {
  box-sizing: border-box;
  display: flex;
  min-height: 26px;
  padding-inline: 5px;
  border-radius: 4px;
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
  font-size: 13px;
}
kbd {
  padding: 0 4px;
  border: 1px solid var(--border);
  border-radius: 3px;
  font: inherit;
  line-height: 16px;
}
footer {
  padding: 4px 6px;
  border-top: 1px solid var(--divider);
  background: var(--bg-elev);
}
.manage {
  width: 100%;
  min-height: 26px;
  padding: 0 4px;
  text-align: start;
}
.manage .chevron {
  margin-inline: auto 4px;
  flex-shrink: 0;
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
  display: block;
  padding: 4px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--text-weak);
  overflow-wrap: anywhere;
}
p {
  margin: 6px 4px;
  overflow-wrap: anywhere;
}
[role='alert'] {
  color: var(--danger-text);
}
.tag-error .button {
  margin-inline: 4px;
}
</style>
