// Run: pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/useSavedFilterTrackCounts.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { computed, effectScope, nextTick, ref, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { SavedSongFilter } from '@renderer/stores/savedSongFilters'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSavedFilterTrackCounts } from './useSavedFilterTrackCounts'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    findDirPathByUuid: (uuid: string) => 'library/CuratedLibrary/' + uuid,
    buildDisplayPathByUuid: (uuid: string) => uuid
  }
}))

type Listener = (
  event: unknown,
  payload: { filePath: string; setItemId?: string; usbScope?: unknown }
) => void
const hot = 'song-hot-cues-updated'
const memory = 'song-memory-cues-updated'
const titleRule: SavedSongFilter = {
  id: 'title',
  name: 'Sun',
  sourceLibrary: 'CuratedLibrary',
  scope: 'library',
  targets: [],
  filters: [{ key: 'title', filterActive: true, filterValue: 'Sun' }]
}
const cueRule: SavedSongFilter = {
  ...titleRule,
  id: 'cues',
  name: 'Pending',
  groups: [{ filters: titleRule.filters }, { filters: [{ key: 'noCues', filterActive: true }] }]
}

function setup() {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  const invoke = vi.fn().mockResolvedValue({ counts: { title: 3, cues: 5 } })
  const listeners = new Map<string, Listener>()
  function on(channel: string, listener: Listener) {
    listeners.set(channel, listener)
    return () => listeners.delete(channel)
  }
  vi.stubGlobal('window', { electron: { ipcRenderer: { on, invoke } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const expanded = ref(true)
  const entries = shallowRef([titleRule, cueRule])
  const scope = effectScope()
  const { counts } = scope.run(() =>
    useSavedFilterTrackCounts({
      runtime: useRuntimeStore(),
      sourceLibrary: () => 'CuratedLibrary',
      expanded,
      entries: computed(() => entries.value),
      scopeOptions: computed(() => [
        { uuid: 'a', name: 'A', label: 'A', kind: 'playlist' as const, ancestorUuids: [] }
      ]),
      missingScopeCounts: computed(() => new Map())
    })
  )!
  return { scope, counts, listeners, invoke, expanded, entries }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('debounces local cue events and recounts only playlists with cue rules while expanded', async () => {
  const { scope, counts, listeners, invoke, expanded, entries } = setup()
  try {
    await vi.advanceTimersByTimeAsync(120)
    expect(counts).toEqual({ title: 3, cues: 5 })
    listeners.get(hot)!(null, { filePath: '/a.wav', setItemId: 'set-item' })
    listeners.get(memory)!(null, { filePath: '/a.wav', usbScope: {} })
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(1)

    invoke.mockResolvedValue({ counts: { cues: 2 } })
    listeners.get(hot)!(null, { filePath: '/a.wav' })
    await vi.advanceTimersByTimeAsync(200)
    listeners.get(memory)!(null, { filePath: '/b.wav' })
    await vi.advanceTimersByTimeAsync(400)
    expect(invoke).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(50)
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke.mock.calls[1][1].items).toMatchObject([
      {
        id: 'cues',
        groupColumns: [
          expect.any(Array),
          expect.arrayContaining([
            expect.objectContaining({ key: 'noCues', filterType: 'noCues', filterActive: true })
          ])
        ]
      }
    ])
    expect(counts).toEqual({ title: 3, cues: 2 })

    expanded.value = false
    await nextTick()
    expect(listeners.size).toBe(0)
    expanded.value = true
    entries.value = [titleRule]
    await nextTick()
    expect(listeners.size).toBe(0)
  } finally {
    scope.stop()
  }
})

it('includes quality rules when their results change during a pending cue recount', async () => {
  const { scope, listeners, invoke, entries } = setup()
  try {
    entries.value = [
      cueRule,
      {
        ...titleRule,
        id: 'quality',
        filters: [{ key: 'audioQuality', filterActive: true, filterValue: 'unchecked' }]
      }
    ]
    await nextTick()
    await vi.advanceTimersByTimeAsync(120)
    invoke.mockClear()
    listeners.get(hot)!(null, { filePath: '/a.wav' })
    listeners.get('audio:quality:changed')!(null, { filePath: '/b.wav' })
    await vi.advanceTimersByTimeAsync(1200)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls[0][1].items).toMatchObject([{ id: 'cues' }, { id: 'quality' }])
  } finally {
    scope.stop()
  }
})

it('merges cue changes into a running full count without publishing stale totals', async () => {
  const { scope, counts, listeners, invoke } = setup()
  try {
    let finish!: () => void
    invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ counts: { title: 1, cues: 99 } })
      })
    )
    await vi.advanceTimersByTimeAsync(120)
    listeners.get(memory)!(null, { filePath: '/a.wav' })
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(1)
    finish()
    await Promise.resolve()
    expect(counts).toEqual({})
    await vi.advanceTimersByTimeAsync(1)
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke.mock.calls[1][1].items).toMatchObject([{ id: 'title' }, { id: 'cues' }])
    expect(counts).toEqual({ title: 3, cues: 5 })
  } finally {
    scope.stop()
  }
  expect(listeners.size).toBe(0)
})
