<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  applySavedColumnFilters,
  captureColumnFilters,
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
const target = shallowRef<SavedFilterScope>(
  entry ? { scope: entry.scope, targets: entry.targets } : { scope: 'library', targets: [] }
)
const defaults = sourceLibrary ? buildSavedFilterConditionColumns(sourceLibrary) : []
const originalColumns = entry ? applySavedColumnFilters(defaults, entry.filters) : defaults
const columns = shallowRef(originalColumns)
const originalFilters = JSON.stringify(captureColumnFilters(originalColumns))
const filters = computed(() => captureColumnFilters(columns.value))
const scopeChanged = computed(
  () => !entry || target.value.scope !== entry.scope || target.value.targets !== entry.targets
)
const conditionsChanged = computed(() => JSON.stringify(filters.value) !== originalFilters)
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
  request.anchor?.focus()
}

function saveEditor(name: string) {
  if (settled || !sourceLibrary || runtime.libraryTree.uuid !== libraryUuid) return
  const { scope, targets } = target.value
  if (!name || !filters.value.length) return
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
  saveError.value = ''
  try {
    if (request.kind === 'create') {
      const created = saved.save(
        libraryUuid,
        sourceLibrary,
        name,
        { scope, targets: namedTargets, filters: filters.value },
        sourceKey
      )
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
        ...(scopeChanged.value ? { scope, targets: namedTargets } : {}),
        ...(conditionsChanged.value ? { filters: filters.value } : {})
      })
    }
  } catch {
    saveError.value = t('savedFilters.saveFailed')
    return
  }
  void close()
}

watch([columns, target], () => {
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
    :columns="columns"
    :target="target"
    :validate-scope="validateScope"
    :scope-options="scopeOptions"
    :source-library="sourceLibrary"
    :scope-only="scopeOnly"
    :save-error="saveError"
    @clear-error="saveError = ''"
    @filter-change="columns = $event"
    @scope="target = $event"
    @apply="saveEditor"
    @cancel="close()"
  />
</template>
