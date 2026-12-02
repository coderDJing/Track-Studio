import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { tagColumnRevision, tagRevision } from './playerTags'
import type { ISongsAreaColumn } from 'src/types/globals'
import type { TagMembership } from '@renderer/utils/tagFilter'

export function useTagFilterMembership(
  source: () => readonly { filePath: string }[],
  columns: () => ISongsAreaColumn[],
  library: () => string
) {
  const membership = shallowRef<TagMembership>(new Map())
  const active = computed(() =>
    columns().some((col) => col.filterType === 'tags' && col.filterActive)
  )
  const paths = computed<string[]>((previous) => {
    const next = active.value
      ? [
          ...new Set(
            source()
              .map((song) => song.filePath)
              .filter(Boolean)
          )
        ]
      : []
    return previous?.length === next.length && next.every((path, i) => path === previous[i])
      ? previous
      : next
  })
  let version = 0
  let running = false
  let disposed = false
  let cache = new Map<string, string[]>()
  async function load() {
    if (running || disposed) return
    running = true
    const reading = version
    try {
      const files = paths.value
      const missing = files.filter((path) => !cache.has(path))
      for (let i = 0; i < missing.length; i += 96) {
        const ids: Record<string, string[]> = await window.electron.ipcRenderer.invoke(
          'song:my-tags-ids',
          missing.slice(i, i + 96)
        )
        if (reading !== version || disposed) return
        for (const [path, tags] of Object.entries(ids)) cache.set(path, tags)
      }
      cache = new Map(files.map((path) => [path, cache.get(path) ?? []]))
      membership.value = new Map(cache)
    } catch (e) {
      if (!disposed && reading === version) {
        console.error('[my-tags] Reading filter membership failed', e)
      }
    } finally {
      running = false
      if (reading !== version && paths.value.length && !disposed) void load()
    }
  }
  watch(
    [paths, library, tagRevision, tagColumnRevision],
    ([files, lib, tags, edits], prev) => {
      version++
      if (!prev || lib !== prev[1] || tags !== prev[2] || edits !== prev[3]) cache = new Map()
      if (lib !== prev?.[1] || !files.length) {
        cache.clear()
        if (membership.value.size) membership.value = new Map()
      }
      if (files.length) void load()
    },
    { immediate: true }
  )
  onScopeDispose(() => {
    disposed = true
    version++
  })
  return membership
}
