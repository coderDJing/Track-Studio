import { computed, onScopeDispose, reactive, watch, type ComputedRef, type Ref } from 'vue'
import {
  applySavedColumnFilters,
  flattenSavedFilterFilters,
  getSavedFilterGroups,
  hasCueFilter,
  isLocalSavedFilterLibrary,
  resolveSavedFilterTargets,
  type SavedFilterLibrary,
  type SavedFilterScopeOption,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { buildSavedFilterConditionColumns } from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import { tagColumnRevision, tagRevision } from '@renderer/composables/playerTags'
import libraryUtils from '@renderer/utils/libraryUtils'
import { libraryTreeTrackCountMap } from '@renderer/utils/libraryTreeSort'
import emitter from '@renderer/utils/mitt'

const DEBOUNCE_MS = 450
type CountScope = 'all' | 'cues'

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
  const cueEntries = computed(() => entries.value.filter(hasCueFilter))

  let timer: ReturnType<typeof setTimeout> | null = null
  let running: CountScope | undefined
  let pending: CountScope | undefined
  let disposed = false

  function buildPayload(request: CountScope) {
    const library = sourceLibrary()
    if (!isLocalSavedFilterLibrary(library)) return null
    const scope = scopeOptions.value
    if (!scope || !entries.value.length) return null

    const baseColumns = buildSavedFilterConditionColumns(library)
    const isSet = library === 'SetLibrary'
    const isMixtape = library === 'MixtapeLibrary'
    const sourcesByUuid = new Map<string, BatchCountSource>()
    const items: BatchCountItem[] = []

    for (const entry of request === 'cues' ? cueEntries.value : entries.value) {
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
    if (disposed || !expanded.value || running || !pending) return
    const request = pending
    pending = undefined
    const payload = buildPayload(request)
    if (!payload) return

    running = request
    try {
      const result = (await window.electron.ipcRenderer.invoke(
        'saved-filter:batch-count',
        payload
      )) as { counts?: Record<string, number> } | null
      if (disposed || !expanded.value || pending) return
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
      running = undefined
      if (pending && !timer) void runCount()
    }
  }

  function scheduleCount(delayMs = DEBOUNCE_MS, request: CountScope = 'all') {
    if (disposed || !expanded.value) return
    if (!isLocalSavedFilterLibrary(sourceLibrary())) return
    // 打点事件只需重算相关规则，不能覆盖尚未完成的全量计数。
    pending = running === 'all' || pending === 'all' ? 'all' : request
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
        if (timer || running) pending = 'all'
        else scheduleCount(1200)
      })
      onCleanup(stop)
    },
    { immediate: true }
  )

  watch(
    () => expanded.value && cueEntries.value.length > 0,
    (enabled, _, onCleanup) => {
      if (!enabled) return
      const onCuesChanged = (
        _event: unknown,
        payload?: { filePath?: string; setItemId?: string; usbScope?: unknown }
      ) => {
        if (!payload?.filePath || payload.setItemId || payload.usbScope) return
        scheduleCount(DEBOUNCE_MS, 'cues')
      }
      const ipc = window.electron.ipcRenderer
      const offHot = ipc.on('song-hot-cues-updated', onCuesChanged)
      const offMemory = ipc.on('song-memory-cues-updated', onCuesChanged)
      onCleanup(() => {
        offHot()
        offMemory()
      })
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

  onScopeDispose(() => {
    disposed = true
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    emitter.off('playlistContentChanged', onContentChanged)
    emitter.off('songsRemoved', onContentChanged)
  })

  return { counts }
}
