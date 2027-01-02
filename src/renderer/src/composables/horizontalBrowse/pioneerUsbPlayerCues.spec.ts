import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useHorizontalBrowseDeckHotCues } from './useHorizontalBrowseDeckHotCues'
import { useHorizontalBrowseDeckMemoryCues } from './useHorizontalBrowseDeckMemoryCues'
import { activeLoopInput } from './horizontalBrowseActiveLoop'
import { resolveCueSourceTimes } from '@shared/songCueTimeBasis'
import type { ISongInfo, ISongHotCue, ISongMemoryCue } from 'src/types/globals'
const { invoke, showError } = vi.hoisted(() => ({ invoke: vi.fn(), showError: vi.fn() }))
vi.mock('@renderer/utils/pioneerUsbWrite', () => ({
  showPioneerUsbWriteError: showError,
  prepareAndApplyPioneerUsbWrite: vi.fn()
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
})
const fixture = () => {
  let song = {
    filePath: 'D:\\Contents\\7.mp3',
    fileName: '7.mp3',
    fileFormat: 'MP3',
    title: 'Fixture',
    artist: '',
    album: '',
    duration: '02:00',
    genre: '',
    label: '',
    bitrate: 320,
    container: 'MP3',
    cover: null,
    externalSourceKind: 'usb',
    pioneerUsbSource: { rootPath: 'D:\\', libraryType: 'oneLibrary', trackId: 7 },
    hotCues: [],
    memoryCues: []
  } as ISongInfo
  const setSong = vi.fn((_deck: unknown, next: ISongInfo | null) => {
    if (next) song = next
  })
  const recall = vi.fn()
  const loop = { sec: 30, isLoop: true, loopEndSec: 34, loopNumerator: 8, loopDenominator: 1 }
  type HotParams = Parameters<typeof useHorizontalBrowseDeckHotCues>[0]
  const hot = useHorizontalBrowseDeckHotCues({
    resolveDeckSong: () => song,
    setDeckSong: setSong,
    resolveDeckMarkerPlacementSec: () => 20.0004,
    resolveDeckPlaying: () => false,
    resolveDeckDurationSeconds: () => 120,
    resolveTransportDeckSnapshot: () =>
      ({}) as ReturnType<HotParams['resolveTransportDeckSnapshot']>,
    buildDeckStoredCueDefinition: () => loop,
    handleDeckHotCueRecall: recall,
    nativeTransport: { seek: vi.fn(), setPlaying: vi.fn(), beatsync: vi.fn() },
    commitDeckStatesToNative: vi.fn(),
    syncDeckRenderState: vi.fn(),
    isDeckLoopActive: () => true
  })
  const memory = useHorizontalBrowseDeckMemoryCues({
    resolveDeckSong: () => song,
    setDeckSong: setSong,
    buildDeckStoredCueDefinition: () => loop,
    handleDeckMemoryCueRecall: recall
  })
  return {
    hot,
    memory,
    recall,
    setSong,
    song: () => song,
    switchSong: (next: ISongInfo) => {
      song = next
    }
  }
}
describe('existing player Cue and Loop buttons write directly to USB', () => {
  it('keeps the same playhead position after writing and reloading an offset MP3', async () => {
    const state = fixture()
    state.song().timeBasisOffsetMs = 25
    const times = { sec: 29.975, loopEndSec: 33.975 }
    const stored = { ...times, isLoop: true, activeLoop: true, source: 'rekordbox' }
    invoke.mockResolvedValue({ ok: true, result: { memoryCues: [stored], hotCues: [] } })
    await state.hot.handleDeckHotCuePress('top', 0)
    await state.memory.handleDeckMemoryCueCreate('top')
    for (const [, payload] of invoke.mock.calls) expect(payload.edit.cue).toMatchObject(times)
    expect(resolveCueSourceTimes(stored, 25)).toEqual(times)
    expect(activeLoopInput(state.song())).toMatchObject({
      activeLoopStartSec: 30,
      activeLoopEndSec: 34
    })
  })
  it.each(['deviceLibrary', 'oneLibrary'] as const)(
    'switches Active Loop only after a successful %s edit',
    async (libraryType) => {
      const state = fixture()
      state.song().pioneerUsbSource!.libraryType = libraryType
      const loop = { sec: 30, loopEndSec: 34, isLoop: true, activeLoop: false }
      state.song().memoryCues = [loop]
      invoke.mockResolvedValueOnce({ ok: false, error: 'Drive changed' })
      await state.memory.handleDeckActiveLoop('top', 30, 34, true)
      expect(state.song().memoryCues?.[0].activeLoop).toBe(false)
      invoke.mockResolvedValueOnce({
        ok: true,
        result: { memoryCues: [{ ...loop, activeLoop: true }] }
      })
      await state.memory.handleDeckActiveLoop('top', 30, 34, true)
      expect(invoke.mock.lastCall?.[1].edit).toEqual({
        kind: 'set-active-loop',
        sec: 30,
        loopEndSec: 34,
        activeLoop: true
      })
      expect(state.song().memoryCues?.[0].activeLoop).toBe(true)
    }
  )
  it('keeps beat fractions on both local saves and switches the exact memory loop', async () => {
    const state = fixture()
    const song = state.song()
    delete song.pioneerUsbSource
    delete song.externalSourceKind
    const cue = { sec: 30, loopEndSec: 34, isLoop: true, loopNumerator: 8, loopDenominator: 1 }
    invoke.mockResolvedValueOnce({ hotCues: [{ ...cue, slot: 0 }] })
    const hot = state.hot.handleDeckHotCuePress('top', 0)
    expect(state.song().hotCues?.[0]).toMatchObject(cue)
    await hot
    expect(invoke).toHaveBeenCalledWith('song:set-hot-cue', expect.objectContaining(cue))
    invoke.mockResolvedValueOnce({ memoryCues: [cue] })
    const memory = state.memory.handleDeckMemoryCueCreate('top')
    expect(state.song().memoryCues?.[0]).toMatchObject(cue)
    await memory
    expect(invoke).toHaveBeenCalledWith('song:add-memory-cue', expect.objectContaining(cue))
    invoke.mockResolvedValueOnce({ memoryCues: [{ ...cue, activeLoop: true }] })
    await state.memory.handleDeckActiveLoop('top', 30, 34, true)
    expect(invoke.mock.lastCall?.[1]).toMatchObject({ activeLoop: true, sec: 30, loopEndSec: 34 })
    expect(state.song().memoryCues?.[0]).toMatchObject({ ...cue, activeLoop: true })
  })
  it('recalls, updates and deletes the specific Engine slot when two loops share a start', async () => {
    const state = fixture()
    const song = state.song()
    song.pioneerUsbSource!.libraryType = 'engineLibrary'
    const a = { kind: 'saved-loop', slot: 0 } as const
    const b = { kind: 'saved-loop', slot: 1 } as const
    song.memoryCues = [
      { sec: 30, loopEndSec: 32, isLoop: true, engineCue: a },
      { sec: 30, loopEndSec: 34, isLoop: true, engineCue: b }
    ]
    await state.memory.handleDeckMemoryCueRecallPress('top', 30, b)
    expect(state.recall).toHaveBeenCalledWith('top', song.memoryCues[1])
    invoke.mockResolvedValue({ ok: true, result: { memoryCues: song.memoryCues } })
    await state.memory.handleDeckMemoryCueCreate('top', b)
    expect(invoke.mock.lastCall?.[1].edit).toMatchObject({
      kind: 'add-memory-cue',
      cue: { engineCue: b, loopEndSec: 34 }
    })
    await state.memory.handleDeckMemoryCueDelete('top', 30, b)
    expect(invoke.mock.lastCall?.[1].edit).toEqual({
      kind: 'delete-memory-cue',
      sec: 30,
      engineCue: b
    })
  })
  it('writes an Engine Hot Cue at the playhead while a saved loop is active', async () => {
    const state = fixture()
    state.song().pioneerUsbSource!.libraryType = 'engineLibrary'
    invoke.mockResolvedValue({ ok: true, result: { hotCues: [{ slot: 1, sec: 20 }] } })
    await state.hot.handleDeckHotCuePress('top', 1)
    expect(invoke.mock.lastCall?.[1].edit.cue).toEqual({
      slot: 1,
      sec: 20,
      isLoop: false,
      loopEndSec: undefined
    })
  })
  it('saves Hot Loop with its beat count and patches the returned native list', async () => {
    const state = fixture()
    const hotCues: ISongHotCue[] = [{ slot: 1, sec: 30, isLoop: true, loopEndSec: 34 }]
    invoke.mockResolvedValue({ ok: true, result: { filePath: state.song().filePath, hotCues } })
    await state.hot.handleDeckHotCuePress('top', 1)
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'pioneer-device-library:edit-song',
      expect.objectContaining({
        source: state.song().pioneerUsbSource,
        edit: {
          kind: 'set-hot-cue',
          cue: {
            slot: 1,
            sec: 30,
            isLoop: true,
            loopEndSec: 34,
            loopNumerator: 8,
            loopDenominator: 1
          }
        }
      })
    )
    expect(state.song().hotCues).toEqual(hotCues)
  })
  it('saves Memory Loop using the ordinary memory button', async () => {
    const state = fixture()
    const memoryCues: ISongMemoryCue[] = [{ sec: 30, isLoop: true, loopEndSec: 34 }]
    invoke.mockResolvedValue({ ok: true, result: { filePath: state.song().filePath, memoryCues } })
    await state.memory.handleDeckMemoryCueCreate('top')
    expect(invoke.mock.calls[0][1].edit).toMatchObject({
      kind: 'add-memory-cue',
      cue: { sec: 30, isLoop: true, loopNumerator: 8, loopDenominator: 1 }
    })
    expect(state.song().memoryCues).toEqual(memoryCues)
  })
  it('recalls an existing Hot Cue without writing', async () => {
    const state = fixture()
    state.song().hotCues = [{ slot: 0, sec: 10 }]
    await state.hot.handleDeckHotCuePress('top', 0)
    expect(state.recall).toHaveBeenCalledOnce()
    expect(invoke).not.toHaveBeenCalled()
  })
  it('keeps a failed save out of the deck state and shows the failure', async () => {
    const state = fixture()
    invoke.mockResolvedValue({ ok: false, error: 'Drive changed' })
    await state.memory.handleDeckMemoryCueCreate('top')
    expect(state.setSong).not.toHaveBeenCalled()
    expect(showError).toHaveBeenCalledWith(expect.any(Error))
  })
  it('does not apply an older save response to a newly loaded song', async () => {
    const state = fixture()
    invoke.mockImplementation(async () => {
      state.switchSong({ ...state.song(), filePath: 'D:\\Contents\\8.mp3' })
      return {
        ok: true,
        result: { filePath: 'D:\\Contents\\7.mp3', hotCues: [{ slot: 1, sec: 30 }] }
      }
    })
    await state.hot.handleDeckHotCuePress('top', 1)
    expect(state.setSong).not.toHaveBeenCalled()
  })
  it('keeps desktop rekordbox sources read only', async () => {
    const state = fixture()
    state.song().externalSourceKind = 'desktop'
    await state.hot.handleDeckHotCuePress('top', 1)
    await state.memory.handleDeckMemoryCueCreate('top')
    expect(invoke).not.toHaveBeenCalled()
  })
})
