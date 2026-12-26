import {
  computed,
  getCurrentInstance,
  onScopeDispose,
  provide,
  shallowReactive,
  watch,
  type InjectionKey
} from 'vue'
import {
  AUDIO_QUALITY_QUERY_LIMIT,
  type AudioQualityUpdate,
  type CollectionHealthQuality
} from '@shared/collectionHealth'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'

type QualityCache = Map<string, CollectionHealthQuality | null>
type QualityReader = (filePath: string) => CollectionHealthQuality | null | undefined
export const audioQualityReaderKey: InjectionKey<QualityReader> = Symbol('audioQualityReader')

function distinctPaths(songs: readonly { filePath: string }[]) {
  const paths = new Map<string, string>()
  for (const { filePath } of songs) {
    const key = rendererFilePathKey(filePath)
    if (key && !paths.has(key)) paths.set(key, filePath)
  }
  return paths
}

async function readQuality(
  paths: Map<string, string>,
  current: () => boolean,
  known?: QualityCache
) {
  const result: QualityCache = new Map()
  const files: string[] = []
  for (const [key, path] of paths) {
    if (known?.has(key)) continue
    result.set(key, null)
    // A pending SET reference must not invalidate a whole batch of absolute paths.
    if (/^(?:[a-z]:\/|\/)/i.test(key) && !key.includes('\0')) files.push(path)
  }
  for (let i = 0; i < files.length && current(); i += AUDIO_QUALITY_QUERY_LIMIT) {
    const hits: AudioQualityUpdate[] = await window.electron.ipcRenderer.invoke(
      'audio:quality:cached',
      { filePaths: files.slice(i, i + AUDIO_QUALITY_QUERY_LIMIT) }
    )
    for (const { filePath, quality } of hits) {
      const key = rendererFilePathKey(filePath)
      if (result.has(key)) result.set(key, quality)
    }
  }
  return result
}

export async function readCachedAudioQuality(
  songs: readonly { filePath: string }[]
): Promise<QualityReader> {
  const values = await readQuality(distinctPaths(songs), () => true)
  return (path) => values.get(rendererFilePathKey(path))
}

/** Per-pane lookup, independent of the song objects and playlist snapshots. */
export function useCachedAudioQuality(
  songs: () => readonly { filePath: string }[],
  enabled: () => boolean,
  library: () => string,
  onChange: () => void
): QualityReader {
  const values = shallowReactive<QualityCache>(new Map())
  const reader: QualityReader = (path) => values.get(rendererFilePathKey(path))
  if (getCurrentInstance()) provide(audioQualityReaderKey, reader)

  const paths = computed<Map<string, string>>((previous) => {
    const next = enabled() ? distinctPaths(songs()) : new Map<string, string>()
    if (previous?.size !== next.size) return next
    for (const key of next.keys()) if (!previous.has(key)) return next
    return previous
  })
  let version = 0
  let busy = false
  let disposed = false

  async function load() {
    if (busy || disposed) return
    busy = true
    const request = version
    const current = () => !disposed && request === version
    try {
      const result = await readQuality(paths.value, current, values)
      if (!current()) return
      let changed = false
      for (const [key, quality] of result) {
        // A newer live result can arrive while an older batch is in flight.
        if (values.has(key)) continue
        values.set(key, quality)
        changed = true
      }
      if (changed) onChange()
    } catch (error) {
      if (current()) console.error('[audio-quality] cache read failed', error)
    } finally {
      busy = false
      if (!disposed && request !== version && paths.value.size) void load()
    }
  }

  watch(
    () => paths.value.size > 0,
    (active, _, onCleanup) => {
      if (!active) return
      const stop = window.electron.ipcRenderer.on(
        'audio:quality:changed',
        (_event, updates: AudioQualityUpdate[]) => {
          let changed = false
          for (const { filePath, quality } of updates) {
            const key = rendererFilePathKey(filePath)
            if (!paths.value.has(key)) continue
            const before = values.get(key)
            if (
              before === quality ||
              (before && quality && JSON.stringify(before) === JSON.stringify(quality))
            )
              continue
            values.set(key, quality)
            changed = true
          }
          if (changed) onChange()
        }
      )
      onCleanup(stop)
    },
    { immediate: true }
  )
  watch(
    [paths, library],
    ([next, id], previous) => {
      version++
      if (id !== previous?.[1] || !next.size) values.clear()
      else for (const key of values.keys()) if (!next.has(key)) values.delete(key)
      if (next.size) void load()
    },
    { immediate: true }
  )
  onScopeDispose(() => {
    disposed = true
  })
  return reader
}
