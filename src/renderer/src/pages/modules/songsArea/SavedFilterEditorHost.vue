<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  applySavedColumnFilters,
  buildSavedFilterQueryPayload,
  captureColumnFilters,
  getSavedFilterGroups,
  getSavedFilterScopeOptions,
  getDjSavedFilterSourceKey,
  isDjSavedFilterLibrary,
  resolveSavedFilterTargets,
  useSavedSongFiltersStore,
  type SavedFilterScope
} from '@renderer/stores/savedSongFilters'
import { getDjSavedFilterOptions } from '../pioneerSongsArea/djSavedFilterSources'
import { buildSavedFilterConditionColumns } from './composables/songColumnStorage'
import type { SavedFilterEditorRequest } from './composables/useSavedFilterEditorRequest'
import SavedFilterEditor from './SavedFilterEditor.vue'
import { t } from '@renderer/utils/translate'
import { clearColumnFilter as clearFilter } from '@renderer/utils/songColumnFilterEdit'
import type { ISongsAreaColumn } from 'src/types/globals'

const { request } = defineProps<{ request: SavedFilterEditorRequest }>()
const emit = defineEmits<{ close: [] }>()
const runtime = useRuntimeStore()
const saved = useSavedSongFiltersStore()
const saveError = ref('')
let settled = false
const libraryUuid = runtime.libraryTree.uuid
const entry = request.kind === 'edit' ? saved.get(libraryUuid, request.entryId) : undefined
const sourceLibrary = request.kind === 'create' ? request.sourceLibrary : entry?.sourceLibrary
const sourceKey = request.kind === 'create' ? request.sourceKey : entry?.sourceKey
const initialScope: SavedFilterScope = entry
  ? { scope: entry.scope, targets: entry.targets }
  : { scope: 'library', targets: [] }
const initialScopeSnapshot = JSON.stringify(initialScope)
const target = shallowRef<SavedFilterScope>(initialScope)
const defaults = sourceLibrary ? buildSavedFilterConditionColumns(sourceLibrary) : []

function columnsFromFilters(filters: ReturnType<typeof captureColumnFilters>): ISongsAreaColumn[] {
  return applySavedColumnFilters(
    defaults.map((column) => clearFilter({ ...column })),
    filters,
    false
  )
}

const originalGroups = getSavedFilterGroups(entry).map((group) => columnsFromFilters(group.filters))
const groupColumns = shallowRef<ISongsAreaColumn[][]>(
  originalGroups.length ? originalGroups : [defaults.map((column) => clearFilter({ ...column }))]
)
const originalPayload = JSON.stringify(
  getSavedFilterGroups({
    filters: captureColumnFilters(originalGroups[0] || []),
    groups: originalGroups.map((columns) => ({ filters: captureColumnFilters(columns) }))
  })
)
const groupsPayload = computed(() =>
  groupColumns.value.map((columns) => ({ filters: captureColumnFilters(columns) }))
)
const scopeChanged = computed(
  () => !entry || target.value.scope !== entry.scope || target.value.targets !== entry.targets
)
const scopeEdited = computed(() => JSON.stringify(target.value) !== initialScopeSnapshot)
const conditionsChanged = computed(
  () =>
    JSON.stringify(getSavedFilterGroups({ filters: [], groups: groupsPayload.value })) !==
    originalPayload
)
const hasRuleChanges = computed(() => scopeEdited.value || conditionsChanged.value)
const scopeOnly = request.kind === 'edit' && request.revealMissing === true
const validateScope = computed(() => scopeOnly || scopeChanged.value || conditionsChanged.value)

const scopeOptions = computed(() => {
  if (!sourceLibrary) return []
  if (!isDjSavedFilterLibrary(sourceLibrary))
    return getSavedFilterScopeOptions(runtime.libraryTree, sourceLibrary)
  const navigator = runtime.pioneerDeviceLibrary
  const snapshot = Object.values(runtime.songsAreaPanels.panes).find(
    (pane) => pane.songListUUID === entry?.id
  )?.djPlaylist?.browser
  const browser =
    getDjSavedFilterSourceKey(navigator) === sourceKey && !navigator.loading
      ? navigator
      : snapshot && getDjSavedFilterSourceKey(snapshot) === sourceKey
        ? snapshot
        : undefined
  return getDjSavedFilterOptions(browser?.treeNodes ?? [])
})

async function close(restoreFocus = true) {
  if (settled) return
  settled = true
  emit('close')
  if (!restoreFocus) return
  await nextTick()
  if (request.anchor?.isConnected) {
    request.anchor.focus({ preventScroll: true })
    return
  }
  if (typeof document === 'undefined') return
  const byEntry =
    request.kind === 'edit'
      ? Array.from(document.querySelectorAll<HTMLElement>('.saved-filter-entry')).find(
          (element) => element.dataset.entryId === request.entryId
        )
      : undefined
  const fallback =
    byEntry ??
    document.querySelector<HTMLElement>(
      '.saved-filter-entry[aria-current="true"], .saved-filter-toggle'
    )
  fallback?.focus({ preventScroll: true })
}

function saveEditor(name: string) {
  if (settled || !sourceLibrary || runtime.libraryTree.uuid !== libraryUuid) return
  const { scope, targets } = target.value
  const query = buildSavedFilterQueryPayload({ scope, targets }, groupsPayload.value)
  if (!name || !query.filters.length) return
  if (validateScope.value && scope === 'selection') {
    const missing = resolveSavedFilterTargets(targets, scopeOptions.value).missing.length
    if (!targets.length || missing) {
      saveError.value = t(
        missing ? 'savedFilters.unavailableTargets' : 'savedFilters.selectTargets',
        {
          count: missing
        }
      )
      return
    }
  }
  const labels = new Map(scopeOptions.value.map(({ uuid, label }) => [uuid, label]))
  const namedTargets = targets.map((item) => ({
    ...item,
    label: labels.get(item.uuid) ?? item.label
  }))
  const namedQuery = buildSavedFilterQueryPayload(
    { scope, targets: namedTargets },
    query.groups || [{ filters: query.filters }]
  )
  saveError.value = ''
  try {
    if (request.kind === 'create') {
      const created = saved.save(libraryUuid, sourceLibrary, name, namedQuery, sourceKey)
      void close(false)
      request.onCreated(created)
      return
    }
    const current = saved.get(libraryUuid, request.entryId)
    if (!current) {
      saveError.value = t('savedFilters.entryUnavailable')
      return
    }
    if (current.name !== name || validateScope.value) {
      saved.update(libraryUuid, {
        ...current,
        name,
        ...(scopeChanged.value ? { scope: namedQuery.scope, targets: namedQuery.targets } : {}),
        ...(conditionsChanged.value
          ? { filters: namedQuery.filters, groups: namedQuery.groups }
          : {})
      })
    }
  } catch {
    saveError.value = t('savedFilters.saveFailed')
    return
  }
  void close()
}

watch([groupColumns, target], () => {
  saveError.value = ''
})

watch(
  () => runtime.libraryTree.uuid,
  () => void close(false)
)
onMounted(() => {
  if (!sourceLibrary) void close()
})
</script>

<template>
  <SavedFilterEditor
    v-if="sourceLibrary"
    :creating="request.kind === 'create'"
    :entry-name="entry?.name"
    :group-columns="groupColumns"
    :target="target"
    :validate-scope="validateScope"
    :has-rule-changes="hasRuleChanges"
    :scope-options="scopeOptions"
    :source-library="sourceLibrary"
    :scope-only="scopeOnly"
    :save-error="saveError"
    @clear-error="saveError = ''"
    @groups-change="groupColumns = $event"
    @scope="target = $event"
    @apply="saveEditor"
    @cancel="close()"
  />
</template>
