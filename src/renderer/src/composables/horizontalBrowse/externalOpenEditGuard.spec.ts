import { computed, effectScope, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { replaceExternalPlaylistFromPaths } from '@renderer/utils/externalPlaylist'
import { buildLiteSongInfo } from '../../../../main/services/songInfoLite'
import { useHorizontalBrowseAudioEditController } from './useHorizontalBrowseAudioEditController'

vi.mock('vue', async (original) => {
  const vue = await original<typeof import('vue')>()
  return { ...vue, onMounted: vi.fn(), onUnmounted: vue.onScopeDispose }
})
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('./useHorizontalBrowseAudioEditPlayback', () => ({
  useHorizontalBrowseAudioEditPlayback: () => ({
    playing: ref(false),
    playheadSec: ref(0),
    ready: ref(false)
  })
}))

afterEach(() => vi.unstubAllGlobals())

it.each(['cancel', 'discard', 'save', 'save-error'] as const)(
  'waits for the editor decision before switching on %s',
  async (decision) => {
    setActivePinia(createPinia())
    const runtime = useRuntimeStore()
    const current = buildLiteSongInfo('editing.wav')
    const next = buildLiteSongInfo('external.wav')
    runtime.externalPlaylist.songs = [current]
    const invoke = vi.fn(async () => ({ scanData: [next] }))
    vi.stubGlobal('window', {
      electron: { ipcRenderer: { invoke, send: vi.fn() } },
      removeEventListener: vi.fn()
    })
    const scope = effectScope()
    const persistToFile = vi.fn(async () => {
      if (decision === 'save-error') throw new Error('write failed')
    })
    try {
      const editor = scope.run(() =>
        useHorizontalBrowseAudioEditController({
          isEditMode: computed(() => true),
          song: ref(current),
          sourceDurationSec: computed(() => 30),
          nativePlaying: computed(() => false),
          nativeSeconds: ref(0),
          quantizeEnabled: ref(false),
          nativeSeek: vi.fn(),
          nativePause: vi.fn(),
          nativeReleaseFile: vi.fn(),
          nativePlayToggle: vi.fn(),
          reloadCurrentSong: vi.fn()
        })
      )!
      editor.attachGridHost({ persistToFile, restoreFromSong: vi.fn(), clearHistory: vi.fn() })
      editor.handleGridDirtyChange(true)
      const play = vi.fn()
      const open = replaceExternalPlaylistFromPaths([next.filePath], play)
      await vi.waitFor(() => expect(editor.leaveOpen.value).toBe(true))
      expect(runtime.externalPlaylist.songs).toEqual([current])
      expect(play).not.toHaveBeenCalled()
      editor.finishLeave(decision === 'save-error' ? 'save' : decision)
      const allowed = decision === 'discard' || decision === 'save'
      expect(await open).toEqual(allowed ? [next] : [])
      expect(runtime.externalPlaylist.songs).toEqual(allowed ? [next] : [current])
      expect(play).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(editor.isDirty.value).toBe(!allowed)
      expect(persistToFile).toHaveBeenCalledTimes(decision.startsWith('save') ? 1 : 0)
    } finally {
      scope.stop()
    }
  }
)
