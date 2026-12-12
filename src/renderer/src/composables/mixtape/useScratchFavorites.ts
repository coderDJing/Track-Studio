import { computed, ref, onScopeDispose } from 'vue'
import { scratchPatterns } from '@shared/mixtapeScratch'
const storageKey = 'mixtape.studio.scratchFavorites.v1'
const pins = ref<string[]>([])
function read() {
  const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
  if (!Array.isArray(raw)) throw Error('Invalid scratch favorites')
  return scratchPatterns.filter((p) => raw.includes(p.pattern)).map((p) => p.pattern)
}
export function useScratchFavorites() {
  const pinError = ref(false)
  function load() {
    try {
      pins.value = read()
      pinError.value = false
    } catch {
      pinError.value = true
    }
  }
  function togglePin(pattern: string) {
    if (!scratchPatterns.some((p) => p.pattern === pattern)) return
    try {
      const next = new Set<string>(read())
      if (next.has(pattern)) next.delete(pattern)
      else next.add(pattern)
      localStorage.setItem(storageKey, JSON.stringify([...next]))
      pins.value = [...next]
      pinError.value = false
    } catch {
      pinError.value = true
    }
  }
  function refresh(event: StorageEvent) {
    if (!event.key || event.key === storageKey) load()
  }
  load()
  window.addEventListener('storage', refresh)
  onScopeDispose(() => window.removeEventListener('storage', refresh))
  const pinned = (pattern: string) => pins.value.includes(pattern)
  const patterns = computed(() =>
    [...scratchPatterns].sort((a, b) => Number(pinned(b.pattern)) - Number(pinned(a.pattern)))
  )
  return { pinned, patterns, pins, togglePin, pinError }
}
