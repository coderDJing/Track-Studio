<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import folderIcon from '@renderer/assets/folder.svg?asset'
import playlistIcon from '@renderer/assets/listIcon.svg?asset'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import PlaylistSearchClearButton from '@renderer/components/PlaylistSearchClearButton.vue'
import SingleCheckbox from '@renderer/components/singleCheckbox.vue'
import {
  resolveSavedFilterTargets,
  type SavedFilterLibrary,
  type SavedFilterScope,
  type SavedFilterScopeOption,
  type SavedFilterScopeTarget
} from '@renderer/stores/savedSongFilters'
import { t, toLibraryDisplayName } from '@renderer/utils/translate'

const props = defineProps<{
  options: SavedFilterScopeOption[]
  sourceLibrary: SavedFilterLibrary
  scopeOnly?: boolean
}>()
const model = defineModel<SavedFilterScope>({ required: true })
const panelId = useId()
const searchInput = useTemplateRef<HTMLInputElement>('searchInput')
const summaryButton = useTemplateRef<HTMLElement>('summaryButton')
const missingTargets = useTemplateRef<HTMLDivElement>('missingTargets')
const open = ref(props.scopeOnly === true)
const flashMissing = ref(false)
const search = ref('')
const expandedFolders = ref(new Set<string>())
const icons = {
  '--scope-folder-icon': `url("${folderIcon}")`,
  '--scope-playlist-icon': `url("${playlistIcon}")`
}

const wholeLibrary = computed(() =>
  props.sourceLibrary === 'PioneerUsb'
    ? t('savedFilters.allUsbPlaylists')
    : t('savedFilters.libraryScope', { library: toLibraryDisplayName(props.sourceLibrary) })
)
const optionsByUuid = computed(() => new Map(props.options.map((option) => [option.uuid, option])))
const selection = computed(() => resolveSavedFilterTargets(model.value.targets, props.options))
const selectedUuids = computed(
  () => new Set([...selection.value.folders, ...selection.value.playlists])
)
const partlySelected = computed(
  () =>
    new Set(
      model.value.targets.flatMap(({ uuid }) => optionsByUuid.value.get(uuid)?.ancestorUuids ?? [])
    )
)
const parentFolders = computed(
  () => new Set(props.options.flatMap(({ ancestorUuids }) => ancestorUuids.slice(-1)))
)
const keyword = computed(() => search.value.trim().toLocaleLowerCase())
const visibleOptions = computed(() => {
  if (!keyword.value)
    return props.options.filter(({ ancestorUuids }) =>
      ancestorUuids.every((uuid) => expandedFolders.value.has(uuid))
    )
  const visible = new Set<string>()
  for (const option of props.options) {
    if (!option.label.toLocaleLowerCase().includes(keyword.value)) continue
    visible.add(option.uuid)
    for (const parent of option.ancestorUuids) visible.add(parent)
  }
  return props.options.filter(({ uuid }) => visible.has(uuid))
})

function targetLabel(target: SavedFilterScopeTarget) {
  const option = optionsByUuid.value.get(target.uuid)
  return (
    (option?.kind === target.kind ? option.label : target.label) ||
    t(target.kind === 'folder' ? 'savedFilters.missingFolderScope' : 'savedFilters.missingScope')
  )
}

const summary = computed(() => {
  if (model.value.scope === 'library') return wholeLibrary.value
  if (!model.value.targets.length) return t('savedFilters.selectTargets')
  if (model.value.targets.length === 1) {
    const target = model.value.targets[0]
    const label = targetLabel(target)
    return target.kind === 'folder' && !selection.value.missing.length
      ? t('savedFilters.folderScope', { path: label })
      : label
  }
  return t('savedFilters.selectedTargets', { count: model.value.targets.length })
})
const summaryTooltip = computed(() =>
  model.value.scope === 'selection' ? model.value.targets.map(targetLabel).join('\n') : ''
)

function openPanel() {
  for (const uuid of partlySelected.value) expandedFolders.value.add(uuid)
  open.value = true
}

async function togglePanel() {
  if (open.value) {
    closePanel()
    return
  }
  openPanel()
  await nextTick()
  searchInput.value?.focus()
}

async function revealMissing() {
  openPanel()
  await nextTick()
  const focusTarget = missingTargets.value ?? searchInput.value
  focusTarget?.focus()
  flashMissing.value = Boolean(missingTargets.value)
}

defineExpose({ revealMissing })

function clearSearch() {
  search.value = ''
  searchInput.value?.focus()
}

function handleEscape(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) {
    event.stopPropagation()
    return
  }
  if (!open.value || (!search.value && props.scopeOnly)) return
  event.stopPropagation()
  event.preventDefault()
  if (search.value) clearSearch()
  else closePanel()
}

function closePanel() {
  if (!open.value || props.scopeOnly) return
  open.value = false
  flashMissing.value = false
  search.value = ''
  summaryButton.value?.querySelector('button')?.focus()
}

function toggleWholeLibrary() {
  model.value = { scope: model.value.scope === 'library' ? 'selection' : 'library', targets: [] }
}

function toggleFolder(uuid: string) {
  if (expandedFolders.value.has(uuid)) expandedFolders.value.delete(uuid)
  else expandedFolders.value.add(uuid)
}

function isCovered(option: SavedFilterScopeOption) {
  return option.ancestorUuids.some((uuid) => selection.value.folders.has(uuid))
}

function removeTarget(uuid: string) {
  model.value = {
    scope: 'selection',
    targets: model.value.targets.filter((target) => target.uuid !== uuid)
  }
}

async function removeMissingTarget(uuid: string) {
  const index = selection.value.missing.findIndex((item) => item.uuid === uuid)
  removeTarget(uuid)
  await nextTick()
  const buttons = missingTargets.value?.querySelectorAll('button')
  const focusTarget = buttons?.[index] ?? buttons?.[index - 1] ?? searchInput.value
  focusTarget?.focus()
}

function toggleTarget(option: SavedFilterScopeOption) {
  if (isCovered(option)) return
  if (selectedUuids.value.has(option.uuid)) {
    removeTarget(option.uuid)
    return
  }
  const { uuid, kind, label } = option
  const remaining =
    kind === 'folder'
      ? model.value.targets.filter(
          (target) => !optionsByUuid.value.get(target.uuid)?.ancestorUuids.includes(uuid)
        )
      : model.value.targets
  model.value = { scope: 'selection', targets: [...remaining, { uuid, kind, label }] }
}
</script>

<template>
  <div class="saved-scope" :style="icons" @keydown.esc="handleEscape">
    <div v-if="!scopeOnly" ref="summaryButton">
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="saved-scope__summary"
        :title="summaryTooltip"
        :aria-label="`${t('savedFilters.scope')} · ${summary}`"
        :aria-expanded="open"
        :aria-controls="open ? panelId : undefined"
        @click="togglePanel"
      >
        <span class="saved-scope__ellipsis">{{ summary }}</span>
        <span class="saved-scope__arrow" aria-hidden="true" />
      </bubbleBoxTrigger>
    </div>
    <div
      v-if="open"
      :id="panelId"
      class="saved-scope__panel"
      :class="{ 'saved-scope__panel--inline': scopeOnly }"
    >
      <SingleCheckbox
        class="saved-scope__library"
        :model-value="model.scope === 'library'"
        @change="toggleWholeLibrary"
      >
        {{ wholeLibrary }}
      </SingleCheckbox>
      <div class="saved-scope__search-wrap">
        <input
          ref="searchInput"
          v-model="search"
          type="search"
          class="saved-scope__search"
          :aria-label="t('savedFilters.searchTargets')"
          :placeholder="t('savedFilters.searchTargets')"
        />
        <PlaylistSearchClearButton v-if="search" @clear="clearSearch" />
      </div>
      <div class="saved-scope__scroll" role="group" :aria-label="t('savedFilters.scope')">
        <div
          v-for="option in visibleOptions"
          :key="option.uuid"
          class="saved-scope__row"
          :style="{ paddingInlineStart: `${Math.min(10, option.ancestorUuids.length) * 14}px` }"
        >
          <bubbleBoxTrigger
            v-if="!keyword && parentFolders.has(option.uuid)"
            tag="button"
            type="button"
            class="saved-scope__expand"
            :aria-label="
              t(
                expandedFolders.has(option.uuid)
                  ? 'savedFilters.collapseFolder'
                  : 'savedFilters.expandFolder',
                { name: option.name }
              )
            "
            :title="
              t(
                expandedFolders.has(option.uuid)
                  ? 'savedFilters.collapseFolder'
                  : 'savedFilters.expandFolder',
                { name: option.name }
              )
            "
            :aria-expanded="expandedFolders.has(option.uuid)"
            @click="toggleFolder(option.uuid)"
          >
            <span class="saved-scope__arrow" aria-hidden="true" />
          </bubbleBoxTrigger>
          <span v-else class="saved-scope__spacer" />
          <SingleCheckbox
            class="saved-scope__item"
            :model-value="selectedUuids.has(option.uuid) || isCovered(option)"
            :disabled="isCovered(option)"
            :indeterminate="
              partlySelected.has(option.uuid) &&
              !selectedUuids.has(option.uuid) &&
              !isCovered(option)
            "
            :aria-label="option.label"
            @change="toggleTarget(option)"
          >
            <span class="saved-scope__option-label">
              <span class="saved-scope__icon" :class="`is-${option.kind}`" aria-hidden="true" />
              <bubbleBoxTrigger
                tag="span"
                class="saved-scope__ellipsis"
                :title="
                  isCovered(option)
                    ? t('savedFilters.coveredTarget', { name: option.label })
                    : option.label
                "
                :only-when-overflow="!isCovered(option)"
              >
                {{ option.name }}
              </bubbleBoxTrigger>
            </span>
          </SingleCheckbox>
        </div>
        <div v-if="!visibleOptions.length" class="saved-scope__empty">
          {{ t(keyword ? 'savedFilters.noMatchingTargets' : 'savedFilters.noTargets') }}
        </div>
      </div>
      <div v-if="selection.missing.length" class="saved-scope__missing-group">
        <div class="saved-scope__missing-heading">
          {{ t('savedFilters.missingTargetsHeading') }}
        </div>
        <div
          ref="missingTargets"
          class="saved-scope__missing-list"
          role="group"
          tabindex="-1"
          :aria-label="t('savedFilters.missingTargetsHeading')"
        >
          <div
            v-for="target in selection.missing"
            :key="target.uuid"
            class="saved-scope__missing flashing-border"
            :class="{ 'is-flashing': flashMissing }"
            @animationend.self="flashMissing = false"
          >
            <span class="saved-scope__icon" :class="`is-${target.kind}`" aria-hidden="true" />
            <bubbleBoxTrigger
              tag="span"
              class="saved-scope__ellipsis"
              :title="targetLabel(target)"
              only-when-overflow
            >
              {{ targetLabel(target) }}
            </bubbleBoxTrigger>
            <button
              type="button"
              class="button button--compact"
              :aria-label="t('savedFilters.removeNamedTarget', { name: targetLabel(target) })"
              @click="removeMissingTarget(target.uuid)"
            >
              {{ t('savedFilters.removeTarget') }}
            </button>
          </div>
        </div>
      </div>
      <div v-if="!scopeOnly" class="saved-scope__footer">
        <span>{{ t('savedFilters.folderTargetHint') }}</span>
        <button type="button" class="button" @click="closePanel()">
          {{ t('savedFilters.doneSelecting') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.saved-scope__summary,
.saved-scope__search {
  box-sizing: border-box;
  width: 100%;
  min-height: 28px;
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
}
.saved-scope__search-wrap {
  position: relative;
  min-width: 0;
}
.saved-scope__search {
  padding-inline-end: 30px;
}
.saved-scope__search::-webkit-search-cancel-button {
  appearance: none;
}
.saved-scope__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  text-align: start;
}
.saved-scope__summary:hover,
.saved-scope__expand:hover,
.saved-scope__library:hover,
.saved-scope__item:not(.is-disabled):hover {
  background: var(--hover);
}
.saved-scope__summary:focus-visible,
.saved-scope__expand:focus-visible,
.saved-scope__search:focus {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.saved-scope__panel {
  display: grid;
  gap: 5px;
  margin-top: 5px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}
.saved-scope__panel--inline {
  gap: 8px;
  margin-top: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
.saved-scope__library,
.saved-scope__item,
.saved-scope__option-label,
.saved-scope__missing,
.saved-scope__footer {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.saved-scope__library,
.saved-scope__item {
  min-height: 25px;
  border-radius: 4px;
  cursor: pointer;
  padding-right: 4px;
}
.saved-scope__library {
  padding-left: 4px;
}
.saved-scope__item :deep(.checkBox) {
  flex-shrink: 0;
}
.saved-scope__item :deep(.text) {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}
.saved-scope__item.is-disabled {
  pointer-events: auto;
}
.saved-scope__item.is-disabled :deep(.text) {
  cursor: default;
}
.saved-scope__scroll,
.saved-scope__missing-list {
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
}
.saved-scope__scroll {
  max-height: min(190px, 28vh);
}
.saved-scope__row {
  display: flex;
  align-items: center;
  min-height: 25px;
  min-width: 0;
}
.saved-scope__item {
  flex: 1;
}
.saved-scope__ellipsis {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.saved-scope__arrow {
  flex: 0 0 6px;
  box-sizing: border-box;
  width: 6px;
  height: 6px;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: rotate(-45deg);
}
.saved-scope__summary .saved-scope__arrow,
.saved-scope__expand[aria-expanded='true'] .saved-scope__arrow {
  transform: rotate(45deg);
}
.saved-scope__summary[aria-expanded='true'] .saved-scope__arrow {
  transform: rotate(-135deg);
}
.saved-scope__expand,
.saved-scope__spacer {
  flex: 0 0 19px;
  height: 22px;
}
.saved-scope__expand {
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-weak);
  padding: 0;
  cursor: pointer;
}
.saved-scope__icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  background: currentColor;
  mask: var(--scope-playlist-icon) center / contain no-repeat;
}
.saved-scope__icon.is-folder {
  mask-image: var(--scope-folder-icon);
}
.saved-scope__footer {
  justify-content: space-between;
  color: var(--text-weak);
}
.saved-scope__footer {
  padding: 5px 0 0;
  border-top: 1px solid var(--border);
}
.saved-scope__footer span {
  font-size: 12px;
}
.saved-scope__missing-group {
  min-width: 0;
  padding-top: 6px;
  border-top: 1px solid var(--divider);
}
.saved-scope__missing-heading {
  padding: 0 4px 2px;
  color: var(--text-weak);
  font-size: 12px;
}
.saved-scope__missing-list {
  max-height: min(80px, 20vh);
  outline: none;
}
.saved-scope__missing {
  min-height: 26px;
  padding: 0 4px;
  border-radius: 4px;
  color: var(--text-weak);
  font-size: 12px;
}
.saved-scope__missing .saved-scope__ellipsis {
  flex: 1;
}
.saved-scope__missing .saved-scope__icon {
  width: 12px;
  height: 12px;
}
.saved-scope__missing button:not(:hover) {
  background: transparent;
}
.saved-scope__missing.is-flashing {
  animation-iteration-count: 3;
}
@media (prefers-reduced-motion: reduce) {
  .saved-scope__missing.is-flashing {
    animation: none;
    box-shadow: inset 0 0 0 1px var(--accent);
  }
}
.saved-scope__missing button,
.saved-scope__footer button {
  flex-shrink: 0;
}
.saved-scope__missing button:focus-visible,
.saved-scope__footer button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.saved-scope__empty {
  padding: 5px 4px;
  color: var(--text-weak);
  font-size: 12px;
}
</style>
