import { onBeforeUnmount, reactive, watch, type ComputedRef, type Ref } from 'vue'
import {
  applySavedColumnFilters,
  flattenSavedFilterFilters,
  getSavedFilterGroups,
  isLocalSavedFilterLibrary,
  resolveSavedFilterTargets,
  type SavedFilterLibrary,
  type SavedFilterScopeOption,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { buildSongsAreaDefaultColumns } from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import { tagColumnRevision, tagRevision } from '@renderer/composables/playerTags'
import libraryUtils from '@renderer/utils/libraryUtils'
import { libraryTreeTrackCountMap } from '@renderer/utils/libraryTreeSort'
import emitter from '@renderer/utils/mitt'

const DEBOUNCE_MS = 450

type BatchCountSource = {
  uuid: string
  path: string
  displayPath?: string
  projectLabel?: string
  expectedTrackCount?: number
}

type BatchCountItem = {
  id: string
  sourceUuids: string[]
  groupColumns: ReturnType<typeof applySavedColumnFilters>[]
}

export function useSavedFilterTrackCounts(options: {
  runtime: ReturnType<typeof useRuntimeStore>
  sourceLibrary: () => SavedFilterLibrary
  expanded: Ref<boolean>
  entries: ComputedRef<SavedSongFilter[]>
  scopeOptions: ComputedRef<SavedFilterScopeOption[] | undefined>
  missingScopeCounts: ComputedRef<Map<string, number>>
}) {
  const { runtime, sourceLibrary, expanded, entries, scopeOptions, missingScopeCounts } = options
  const counts = reactive<Record<string, number>>({})
  const baseColumns = buildSongsAreaDefaultColumns('default')

  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let rerunQueued = false
  let disposed = false
  let requestSeq = 0

  function buildPayload() {
    const library = sourceLibrary()
    if (!isLocalSavedFilterLibrary(library)) return null
    const scope = scopeOptions.value
    if (!scope || !entries.value.length) return null

    const isSet = library === 'SetLibrary'
    const isMixtape = library === 'MixtapeLibrary'
    const sourcesByUuid = new Map<string, BatchCountSource>()
    const items: BatchCountItem[] = []

    for (const entry of entries.value) {
      if ((missingScopeCounts.value.get(entry.id) ?? 0) > 0) continue
      const selected = resolveSavedFilterTargets(entry.targets, scope)
      const sourceUuids: string[] = []
      for (const option of scope) {
        if (option.kind !== 'playlist') continue
        if (
          entry.scope === 'selection' &&
          !selected.playlists.has(option.uuid) &&
          !option.ancestorUuids.some((ancestor) => selected.folders.has(ancestor))
        ) {
          continue
        }
        const path = libraryUtils.findDirPathByUuid(option.uuid)
        if (!path && !isSet && !isMixtape) continue
        sourceUuids.push(option.uuid)
        if (!sourcesByUuid.has(option.uuid)) {
          const displayPath = isMixtape
            ? option.label
            : libraryUtils.buildDisplayPathByUuid(option.uuid, { includeLibraryName: !isSet })
          sourcesByUuid.set(option.uuid, {
            uuid: option.uuid,
            path,
            displayPath,
            projectLabel: isMixtape ? option.label : undefined,
            expectedTrackCount:
              typeof libraryTreeTrackCountMap[option.uuid] === 'number'
                ? libraryTreeTrackCountMap[option.uuid]
                : undefined
          })
        }
      }
      const groups = getSavedFilterGroups(entry)
      const groupColumns = groups.map((group) =>
        applySavedColumnFilters(baseColumns, group.filters, false)
      )
      items.push({
        id: entry.id,
        sourceUuids,
        groupColumns
      })
    }

    if (!items.length) return null
    return {
      sourceLibrary: library,
      sources: [...sourcesByUuid.values()],
      items,
      keyStyle:
        runtime.setting.keyDisplayStyle === 'Camelot' ? ('Camelot' as const) : ('Classic' as const)
    }
  }

  async function runCount() {
    if (disposed || !expanded.value) return
    if (running) {
      rerunQueued = true
      return
    }
    const payload = buildPayload()
    if (!payload) return

    running = true
    const seq = ++requestSeq
    try {
      const result = (await window.electron.ipcRenderer.invoke(
        'saved-filter:batch-count',
        payload
      )) as { counts?: Record<string, number> } | null
      if (disposed || seq !== requestSeq) return
      if (result?.counts && typeof result.counts === 'object') {
        for (const [id, count] of Object.entries(result.counts)) {
          if (typeof count === 'number' && Number.isFinite(count) && counts[id] !== count) {
            counts[id] = count
          }
        }
      }
    } catch {
      // 计数失败时静默保留旧值，不打扰用户操作
    } finally {
      running = false
      if (rerunQueued && !disposed && expanded.value) {
        rerunQueued = false
        scheduleCount()
      }
    }
  }

  function scheduleCount(delayMs = DEBOUNCE_MS) {
    if (disposed || !expanded.value) return
    if (!isLocalSavedFilterLibrary(sourceLibrary())) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void runCount()
    }, delayMs)
  }

  const onContentChanged = () => scheduleCount()

  watch(
    () =>
      expanded.value &&
      isLocalSavedFilterLibrary(sourceLibrary()) &&
      entries.value.some((entry) =>
        flattenSavedFilterFilters(entry).some(
          (col) => col.key === 'audioQuality' && col.filterActive
        )
      ),
    (hasQualityRules, _, onCleanup) => {
      if (!hasQualityRules) return
      const stop = window.electron.ipcRenderer.on('audio:quality:changed', () => {
        if (running) rerunQueued = true
        else if (!timer) scheduleCount(1200)
      })
      onCleanup(stop)
    },
    { immediate: true }
  )

  watch(
    [
      expanded,
      () => runtime.libraryTree.uuid,
      () => runtime.setting.keyDisplayStyle,
      entries,
      scopeOptions,
      tagRevision,
      tagColumnRevision
    ],
    ([isExpanded]) => {
      if (!isExpanded) return
      scheduleCount(120)
    },
    { immediate: true }
  )

  emitter.on('playlistContentChanged', onContentChanged)
  emitter.on('songsRemoved', onContentChanged)

  onBeforeUnmount(() => {
    disposed = true
    requestSeq += 1
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    emitter.off('playlistContentChanged', onContentChanged)
    emitter.off('songsRemoved', onContentChanged)
  })

  return { counts }
}
