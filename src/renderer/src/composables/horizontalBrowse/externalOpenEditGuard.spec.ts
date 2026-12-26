import { computed, effectScope, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { replaceExternalPlaylistFromPaths } from '@renderer/utils/externalPlaylist'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import * as eligibility from './horizontalBrowseAudioEditEligibility'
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
    pause: vi.fn(),
    preparing: ref(false),
    ready: ref(false)
  })
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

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

it('keeps the Cue draft after a conflicting overwrite and permits saving a new version', async () => {
  setActivePinia(createPinia())
  vi.spyOn(eligibility, 'isWritableFrkbAudioEditContext').mockReturnValue(true)
  const song = ref(buildLiteSongInfo('editing.wav'))
  const invoke = vi.fn(async (channel: string, payload?: { target?: string }) => {
    if (channel !== 'song-edit:commit') return
    if (payload?.target === 'overwrite') throw new Error('IPC error: SONG_EDIT_CUE_CONFLICT')
    return { outputFilePath: 'editing v2.wav', overwritten: false }
  })
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke, send: vi.fn() } },
    removeEventListener: vi.fn()
  })
  const scope = effectScope()
  try {
    const editor = scope.run(() =>
      useHorizontalBrowseAudioEditController({
        isEditMode: computed(() => true),
        song,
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
    editor.session.setMemoryCue(3)
    song.value.hotCues = [{ slot: 1, sec: 4 }]
    expect(await editor.commitSave({ target: 'overwrite', format: 'original' })).toBe(false)
    expect(invoke).toHaveBeenCalledWith(
      'song-edit:commit',
      expect.objectContaining({
        beforeCues: { hotCues: [], memoryCues: [] },
        memoryCues: [expect.objectContaining({ sec: 3 })]
      })
    )
    expect(editor.saveError.value).toBe('audioEdit.cueConflict')
    expect(editor.isDirty.value).toBe(true)
    expect(editor.session.memoryCues.value).toMatchObject([{ sec: 3 }])
    expect(await editor.commitSave({ target: 'new-version', format: 'original' })).toBe(true)
    expect(editor.session.readSourceCues()).toEqual({ hotCues: [], memoryCues: [] })
  } finally {
    scope.stop()
  }
})

it('saves a grid alone and retries a failed grid write on the same exported version', async () => {
  setActivePinia(createPinia())
  vi.spyOn(eligibility, 'isWritableFrkbAudioEditContext').mockReturnValue(true)
  const current = buildLiteSongInfo('editing.wav')
  current.bpm = 100
  const edited = createSongBeatGridMapV2FromFixedGrid({
    bpm: 120,
    firstBeatMs: 0,
    downbeatBeatOffset: 0,
    source: 'manual'
  })!
  const output = 'editing v2.wav'
  let rejectGridWrite = false
  const invoke = vi.fn(async (channel: string, payload?: { filePath: string }) => {
    if (channel === 'song-edit:commit') return { outputFilePath: output }
    if (
      channel === 'mixtape:update-grid-definition' &&
      payload?.filePath === output &&
      rejectGridWrite
    )
      throw new Error('grid write failed')
  })
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke, send: vi.fn() } },
    removeEventListener: vi.fn()
  })
  const scope = effectScope()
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
    editor.session.gridBinding.write(edited)
    expect(editor.canSave.value).toBe(true)
    editor.requestSave()
    await vi.waitFor(() => expect(editor.saving.value).toBe(false))
    expect(invoke).toHaveBeenCalledWith(
      'mixtape:update-grid-definition',
      expect.objectContaining({ filePath: current.filePath, beatGridMap: edited })
    )
    expect(invoke.mock.calls.some(([channel]) => channel === 'song-edit:commit')).toBe(false)
    expect(editor.isDirty.value).toBe(false)

    editor.session.setPitchSemitones(1)
    const save = () => editor.commitSave({ target: 'new-version', format: 'original' })
    rejectGridWrite = true
    expect(await save()).toBe(false)
    expect(editor.isDirty.value).toBe(true)
    rejectGridWrite = false
    expect(await save()).toBe(true)
    expect(editor.isDirty.value).toBe(false)
    expect(invoke.mock.calls.filter(([channel]) => channel === 'song-edit:commit')).toHaveLength(1)
    expect(invoke).toHaveBeenCalledWith(
      'mixtape:update-grid-definition',
      expect.objectContaining({ filePath: output, beatGridMap: edited })
    )
  } finally {
    scope.stop()
  }
})

it.each(['cancel', 'discard', 'save', 'save-error'] as const)(
  'reuses edit-mode leave handling for USB grid changes on %s',
  async (decision) => {
    setActivePinia(createPinia())
    const current = buildLiteSongInfo('/Volumes/Demo/Contents/test.wav')
    current.externalSourceKind = 'usb'
    current.pioneerUsbSource = { rootPath: '/Volumes/Demo', libraryType: 'oneLibrary', trackId: 12 }
    const entries = Array.from({ length: 40 }, (_, i) => ({
      beatNumber: 1 + (i % 4),
      bpm: 120,
      timeMs: i * 500
    }))
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'pioneer-device-library:inspect-grid')
        return { revision: 'disk', durationMs: 20000, entries, marker: 0 }
      if (channel === 'pioneer-device-library:edit-song')
        return { ok: true, result: { filePath: current.filePath, rekordboxGridEntries: entries } }
      throw new Error('Unexpected write ' + channel)
    })
    vi.stubGlobal('window', {
      electron: { ipcRenderer: { invoke, send: vi.fn() } },
      removeEventListener: vi.fn()
    })
    if (decision === 'save-error') {
      const editing = await import('@renderer/utils/pioneerUsbEditing')
      vi.spyOn(editing, 'editPioneerUsbSong').mockResolvedValue(null)
    }
    const scope = effectScope()
    try {
      const editor = scope.run(() =>
        useHorizontalBrowseAudioEditController({
          isEditMode: computed(() => true),
          song: ref(current),
          sourceDurationSec: computed(() => 20),
          nativePlaying: computed(() => false),
          nativeSeconds: ref(2.5),
          quantizeEnabled: ref(false),
          nativeSeek: vi.fn(),
          nativePause: vi.fn(),
          nativeReleaseFile: vi.fn(),
          nativePlayToggle: vi.fn(),
          reloadCurrentSong: vi.fn()
        })
      )!
      const grid = editor.usbGrid
      await vi.waitFor(() => expect(grid.ready.value).toBe(true))
      expect(editor.subMode.value).toBe('grid')
      expect(editor.enabled.value).toBe(false)
      grid.split()
      grid.density('double')
      expect(grid.preview.value?.entries[6].bpm).toBe(240)
      expect(grid.preview.value?.entries[4].bpm).toBe(120)
      grid.undo()
      expect(grid.preview.value?.entries[6].bpm).toBe(120)
      grid.redo()
      expect(grid.preview.value?.entries[6].bpm).toBe(240)
      expect(editor.canSave.value).toBe(true)
      expect(invoke).toHaveBeenCalledTimes(1)
      const allow = editor.confirmSongReplacement()
      expect(editor.leaveOpen.value).toBe(true)
      editor.finishLeave(decision === 'save-error' ? 'save' : decision)
      const allowed = decision === 'save' || decision === 'discard'
      expect(await allow).toBe(allowed)
      expect(editor.isDirty.value).toBe(!allowed)
      expect(
        invoke.mock.calls.filter(([channel]) => channel === 'pioneer-device-library:edit-song')
      ).toHaveLength(decision === 'save' ? 1 : 0)
      if (decision === 'save')
        expect(invoke).toHaveBeenCalledWith(
          'pioneer-device-library:edit-song',
          expect.objectContaining({
            edit: expect.objectContaining({
              plan: {
                revision: 'disk',
                commands: [
                  { type: 'range', positionMs: 2500, rangeMs: 2500 },
                  { type: 'double', positionMs: 2500, rangeMs: 2500 }
                ]
              }
            })
          })
        )
    } finally {
      scope.stop()
    }
  }
)
