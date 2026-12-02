import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import { tagColumnRevision, tagRevision } from '@renderer/composables/playerTags'

type Labels = Record<string, string[] | null>
export function useSongTagColumn(paths: Ref<string[]>, library: () => string) {
  const labels = shallowRef<Labels>({})
  let generation = 0
  let reading = false
  let timer: ReturnType<typeof setTimeout>
  let disposed = false
  const dirty = new Set<string>()
  const visible = computed<string[]>((previous) => {
    const next = [...new Set(paths.value.filter(Boolean))]
    return previous?.length === next.length && next.every((value, i) => value === previous[i])
      ? previous
      : next
  })

  async function load() {
    if (reading || disposed) return
    reading = true
    const version = generation
    try {
      const missing = visible.value.filter(
        (path) => dirty.has(path) || !Object.hasOwn(labels.value, path)
      )
      for (let i = 0; i < missing.length; i += 8) {
        const batch = missing.slice(i, i + 8)
        let result: Labels
        try {
          result = await window.electron.ipcRenderer.invoke('song:my-tags-labels', batch)
        } catch (error) {
          console.error('[my-tags] Reading list labels failed', error)
          result = Object.fromEntries(batch.map((path) => [path, null]))
        }
        if (version !== generation || disposed) break
        batch.forEach((path) => dirty.delete(path))
        labels.value = { ...labels.value, ...result }
      }
    } finally {
      reading = false
      if (version !== generation && !disposed) schedule()
    }
  }
  function schedule() {
    clearTimeout(timer)
    if (visible.value.length) timer = setTimeout(load, 60)
  }
  watch(
    [visible, library, tagRevision, tagColumnRevision],
    ([files, lib, tags, edits], previous) => {
      generation++
      const reusable = previous && lib === previous[1]
      if (!reusable || tags !== previous[2] || edits !== previous[3]) {
        dirty.clear()
        files.forEach((path) => dirty.add(path))
      }
      labels.value = reusable
        ? Object.fromEntries(
            files
              .filter((path) => Array.isArray(labels.value[path]))
              .map((path) => [path, labels.value[path]])
          )
        : {}
      schedule()
    },
    { immediate: true }
  )
  onScopeDispose(() => {
    disposed = true
    clearTimeout(timer)
  })
  return labels
}
