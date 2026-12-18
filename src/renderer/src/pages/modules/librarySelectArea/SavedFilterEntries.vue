<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import filterIcon from '@renderer/assets/filterIcon.svg?asset'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import SavedFilterEntry from './SavedFilterEntry.vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import confirm from '@renderer/components/confirmDialog'
import { useOpenSavedFilterEditor } from '../songsArea/composables/useSavedFilterEditorRequest'
import { usePlaylistViewSettingsStore } from '@renderer/stores/playlistViewSettings'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  getSavedFilterScopeOptions,
  isDjSavedFilterLibrary,
  resolveSavedFilterTargets,
  useSavedSongFiltersStore,
  type SavedFilterLibrary,
  type SavedFilterScopeOption,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import {
  activateSongsAreaPane,
  clearSongsAreaPaneBySongListUUID,
  replaceSongsAreaPaneSongList,
  resolveSongsAreaPaneForLibraryClick,
  showSongListInPane
} from '@renderer/utils/songsAreaSplit'
import type { SplitSongsAreaPaneKey } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import {
  buildSavedFilterContextMenuArr,
  runLocalSavedFilterMenuAction
} from './savedFilterContextMenu'
import { useSavedFilterTrackCounts } from './useSavedFilterTrackCounts'

const filterIconStyle = { '--saved-filter-icon': `url("${filterIcon}")` }
const props = defineProps<{
  sourceLibrary: SavedFilterLibrary
  sourceKey?: string
  externalScopeOptions?: SavedFilterScopeOption[]
  openExternalEntry?: (entry: SavedSongFilter) => void
  openExternalEntryInPane?: (entry: SavedSongFilter, pane: SplitSongsAreaPaneKey) => void
}>()
const expansionKey =
  props.sourceLibrary === 'CuratedLibrary'
    ? 'frkb.savedFiltersExpanded'
    : `frkb.savedFiltersExpanded.${props.sourceLibrary}`
const runtime = useRuntimeStore()
const saved = useSavedSongFiltersStore()
const openEditor = useOpenSavedFilterEditor()
const viewSettings = usePlaylistViewSettingsStore()
const expanded = ref(localStorage.getItem(expansionKey) === 'true')
const optionsId = useId()
const options = useTemplateRef<HTMLDivElement>('options')
const createButton = useTemplateRef<HTMLButtonElement>('createButton')
const entries = computed(() =>
  saved
    .list(runtime.libraryTree.uuid)
    .filter(
      ({ sourceLibrary, sourceKey }) =>
        sourceLibrary === props.sourceLibrary && sourceKey === props.sourceKey
    )
)
const activeEntry = computed(() =>
  entries.value.find(({ id }) => id === runtime.songsArea.songListUUID)
)
const scopeOptions = computed(() =>
  isDjSavedFilterLibrary(props.sourceLibrary)
    ? props.externalScopeOptions
    : runtime.libraryTreeLoading
      ? undefined
      : getSavedFilterScopeOptions(runtime.libraryTree, props.sourceLibrary)
)
const missingScopeCounts = computed(() => {
  const scope = scopeOptions.value
  return new Map(
    scope
      ? entries.value
          .filter((entry) => entry.scope === 'selection')
          .map((entry) => [
            entry.id,
            resolveSavedFilterTargets(entry.targets, scope).missing.length
          ])
      : []
  )
})
const { counts: trackCounts } = useSavedFilterTrackCounts({
  runtime,
  sourceLibrary: () => props.sourceLibrary,
  expanded,
  entries,
  scopeOptions,
  missingScopeCounts
})

function setExpanded(value: boolean) {
  expanded.value = value
  try {
    localStorage.setItem(expansionKey, String(value))
  } catch {
    // The section can still expand in the current session.
  }
}

function open(entry: SavedSongFilter) {
  if (props.openExternalEntry) {
    props.openExternalEntry(entry)
    return
  }
  const pane = resolveSongsAreaPaneForLibraryClick(runtime)
  runtime.selectedPlaylistIds = []
  replaceSongsAreaPaneSongList(runtime, pane, entry.id)
  activateSongsAreaPane(runtime, pane)
}

function startCreation() {
  if (!runtime.libraryTree.uuid) return
  openEditor({
    kind: 'create',
    sourceLibrary: props.sourceLibrary,
    sourceKey: props.sourceKey,
    anchor: createButton.value,
    async onCreated(entry) {
      setExpanded(true)
      open(entry)
      await nextTick()
      options.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus()
    }
  })
}

async function showMenu(event: MouseEvent, entryId: string) {
  const libraryUuid = runtime.libraryTree.uuid
  const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const menuArr = buildSavedFilterContextMenuArr(props.sourceLibrary)
  const result = await rightClickMenu({
    menuArr,
    clickEvent: event
  })
  if (result === 'cancel' || libraryUuid !== runtime.libraryTree.uuid) return
  const entry = saved.get(libraryUuid, entryId)
  if (!entry) return
  if (
    result.menuName === 'playlist.showInLeftPane' ||
    result.menuName === 'playlist.showInRightPane'
  ) {
    const pane: SplitSongsAreaPaneKey =
      result.menuName === 'playlist.showInLeftPane' ? 'left' : 'right'
    if (props.openExternalEntryInPane) {
      props.openExternalEntryInPane(entry, pane)
    } else {
      runtime.selectedPlaylistIds = []
      showSongListInPane(runtime, pane, entry.id)
    }
    return
  }
  if (result.menuName === 'savedFilters.edit') {
    openEditor({ kind: 'edit', entryId, anchor })
    return
  }
  if (result.menuName === 'savedFilters.duplicate') {
    const duplicateName = `${entry.name} ${t('savedFilters.duplicateSuffix')}`.trim()
    try {
      const created = saved.save(
        libraryUuid,
        entry.sourceLibrary,
        duplicateName,
        {
          scope: entry.scope,
          targets: [...entry.targets],
          filters: entry.filters,
          groups: entry.groups
        },
        entry.sourceKey
      )
      setExpanded(true)
      open(created)
      await nextTick()
      options.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus()
    } catch {
      await confirm({
        title: t('common.error'),
        content: [t('savedFilters.saveFailed')],
        confirmShow: false
      })
    }
    return
  }
  if (await runLocalSavedFilterMenuAction(result.menuName, entry, runtime)) {
    return
  }
  if (result.menuName !== 'savedFilters.remove') return
  const decision = await confirm({
    confirmText: t('savedFilters.remove'),
    title: t('savedFilters.remove'),
    content: [t('savedFilters.removeConfirm', { name: entry.name })],
    confirmOnEnter: false,
    destructive: true
  })
  if (decision !== 'confirm' || libraryUuid !== runtime.libraryTree.uuid) return
  const removedIndex = entries.value.findIndex((item) => item.id === entry.id)
  try {
    saved.remove(libraryUuid, entry.id)
  } catch {
    await confirm({
      title: t('common.error'),
      content: [t('savedFilters.removeFailed')],
      confirmShow: false
    })
    return
  }
  clearSongsAreaPaneBySongListUUID(runtime, entry.id)
  viewSettings.removePlaylists(libraryUuid, [entry.id], runtime.setting.persistSongFilters)
  await nextTick()
  const buttons = Array.from(
    options.value?.querySelectorAll<HTMLElement>('.saved-filter-entry') ?? []
  )
  const focusTarget =
    (removedIndex >= 0 ? (buttons[removedIndex] ?? buttons[removedIndex - 1]) : buttons[0]) ??
    createButton.value
  focusTarget?.focus({ preventScroll: true })
}
</script>

<template>
  <section
    v-if="runtime.libraryTree.uuid"
    class="unselectable saved-filter-entries"
    data-native-space-activation
    :aria-label="t('savedFilters.heading')"
    @click.stop
    @contextmenu.stop
    @keydown.space.stop
    @keyup.space.stop
  >
    <div class="saved-filter-heading">
      <button
        type="button"
        class="saved-filter-toggle"
        :class="{ 'has-active-filter': activeEntry }"
        :aria-expanded="expanded"
        :aria-controls="optionsId"
        @click="setExpanded(!expanded)"
      >
        <span class="saved-filter-icon" :style="filterIconStyle" aria-hidden="true" />
        <span>{{ t('savedFilters.heading') }}</span>
        <span class="saved-filter-chevron" aria-hidden="true" />
      </button>
      <button
        ref="createButton"
        type="button"
        class="saved-filter-create"
        :aria-label="t('savedFilters.create')"
        @click="startCreation"
      >
        <span class="saved-filter-plus" aria-hidden="true" />
      </button>
      <bubbleBox :dom="createButton || undefined" :title="t('savedFilters.create')" />
    </div>
    <div v-show="expanded" :id="optionsId" ref="options" class="saved-filter-options">
      <template v-if="expanded">
        <SavedFilterEntry
          v-for="entry in entries"
          :key="entry.id"
          :entry-id="entry.id"
          :name="entry.name"
          :active="activeEntry?.id === entry.id"
          :missing-count="missingScopeCounts.get(entry.id) ?? 0"
          :track-count="trackCounts[entry.id] ?? null"
          @open="open(entry)"
          @menu="showMenu($event, entry.id)"
          @edit-scope="
            openEditor({ kind: 'edit', entryId: entry.id, anchor: $event, revealMissing: true })
          "
        />
        <span v-if="!entries.length" class="saved-filter-empty">{{ t('savedFilters.empty') }}</span>
      </template>
    </div>
  </section>
</template>

<style scoped lang="scss">
.saved-filter-entries {
  flex: 0 0 auto;
  border-top: 1px solid var(--divider);
  background: var(--bg-chrome);
}
.saved-filter-heading {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 6px;
}
.saved-filter-toggle,
.saved-filter-create {
  color: var(--text-weak);
  background: transparent;
  border: 0;
  border-radius: 4px;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}
.saved-filter-toggle,
.saved-filter-create {
  display: flex;
  align-items: center;
  height: 24px;
}
.saved-filter-toggle {
  flex: 1;
  min-width: 0;
  text-align: start;
  white-space: nowrap;
  gap: 6px;
  padding: 0 4px;
}
.saved-filter-create {
  flex: 0 0 24px;
  justify-content: center;
  padding: 0;
}
.saved-filter-toggle:hover,
.saved-filter-create:hover {
  background-color: var(--hover);
}
.saved-filter-toggle:focus-visible,
.saved-filter-create:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.saved-filter-icon {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  background: currentColor;
  mask: var(--saved-filter-icon) center / contain no-repeat;
}
.has-active-filter .saved-filter-icon {
  color: var(--accent);
}
.saved-filter-chevron {
  flex: 0 0 5px;
  height: 5px;
  margin-inline-start: auto;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: rotate(-45deg);
  color: var(--text-weak);
}
.saved-filter-toggle[aria-expanded='true'] .saved-filter-chevron {
  transform: translateY(-2px) rotate(45deg);
}
.saved-filter-plus {
  width: 12px;
  height: 12px;
  background:
    linear-gradient(currentColor, currentColor) center / 12px 1px no-repeat,
    linear-gradient(currentColor, currentColor) center / 1px 12px no-repeat;
}
.saved-filter-options {
  max-height: min(156px, 30vh);
  overflow-y: auto;
  padding: 0 6px 5px;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
}
.saved-filter-empty {
  display: block;
  padding: 2px 0 4px 23px;
  color: var(--text-weak);
  font-size: 12px;
}
</style>
