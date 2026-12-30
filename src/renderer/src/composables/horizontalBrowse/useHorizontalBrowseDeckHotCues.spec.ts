import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { resolveWaveformHotCues } from '@renderer/utils/setHotCuePreview'
import type { ISongHotCue, ISongInfo } from 'src/types/globals'
import { useHorizontalBrowseDeckHotCues } from './useHorizontalBrowseDeckHotCues'
import { useHorizontalBrowseDeckQuantize } from './useHorizontalBrowseDeckQuantize'
import { resolveHorizontalBrowseCuePointSec } from './horizontalBrowseDetailMath'

describe('useHorizontalBrowseDeckHotCues optimistic UI and background persistence', () => {
  const invoke = vi.fn()

  beforeEach(() => {
    invoke.mockReset()
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke
        }
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const createFixture = (setItemId?: string, resolveMarker?: () => number) => {
    let topSong: ISongInfo | null = {
      filePath: 'D:\\Library\\track.mp3',
      setItemId,
      fileName: 'track.mp3',
      fileFormat: 'mp3',
      cover: null,
      title: 'Track',
      artist: 'Artist',
      album: undefined,
      duration: '04:00',
      genre: undefined,
      label: undefined,
      bitrate: undefined,
      container: undefined,
      hotCues: []
    }
    const bottomSong = setItemId ? { ...topSong, setItemId: 'another' } : null
    let placementSec = 16.25
    const setDeckSong = vi.fn((_deck: 'top' | 'bottom', next: ISongInfo | null) => {
      topSong = next
    })
    const recall = vi.fn(async () => {})

    type Params = Parameters<typeof useHorizontalBrowseDeckHotCues>[0]
    const hotCues = useHorizontalBrowseDeckHotCues({
      resolveDeckSong: (deck) => (deck === 'top' ? topSong : bottomSong),
      setDeckSong,
      resolveDeckMarkerPlacementSec: resolveMarker ?? (() => placementSec),
      resolveDeckPlaying: () => true,
      resolveDeckDurationSeconds: () => 240,
      resolveTransportDeckSnapshot: () =>
        ({}) as ReturnType<Params['resolveTransportDeckSnapshot']>,
      buildDeckStoredCueDefinition: () => ({ sec: placementSec, isLoop: false }),
      handleDeckHotCueRecall: recall,
      nativeTransport: { seek: vi.fn(), setPlaying: vi.fn(), beatsync: vi.fn() },
      commitDeckStatesToNative: vi.fn(),
      syncDeckRenderState: vi.fn(),
      isDeckLoopActive: () => false
    })

    return {
      hotCues,
      setDeckSong,
      recall,
      getSong: () => topSong,
      setPlacementSec: (sec: number) => {
        placementSec = sec
      }
    }
  }

  it.each([true, false])(
    '拖动中连续设置 Hot Cue 按每次按键时的位置写入，量化=%s',
    async (quantized) => {
      let pointer = 8.12
      const q = useHorizontalBrowseDeckQuantize({
        resolveDeckPlaying: () => false,
        resolveDeckCurrentSeconds: () => 2,
        resolveDeckRenderCurrentSeconds: () => 2,
        resolveDeckActiveDragAnchorSec: () => pointer,
        resolveDeckDurationSeconds: () => 240,
        resolveDeckGridBpm: () => 120,
        resolveDeckSong: () => getSong(),
        resolveCuePointSec: resolveHorizontalBrowseCuePointSec
      })
      if (!quantized) q.toggleDeckQuantize('top')
      const { hotCues, getSong } = createFixture(undefined, () =>
        q.resolveDeckMarkerPlacementSec('top')!
      )
      const expected = quantized ? [8, 12.5] : [8.12, 12.4]
      const saved = expected.map((sec, slot) => ({ slot, sec }))
      invoke
        .mockResolvedValueOnce({ hotCues: saved.slice(0, 1) })
        .mockResolvedValueOnce({ hotCues: saved })
      const first = hotCues.handleDeckHotCuePress('top', 0)
      pointer = 12.4
      const second = hotCues.handleDeckHotCuePress('top', 1)
      pointer = 16
      expect(getSong()?.hotCues?.map((cue) => cue.sec)).toEqual(expected)
      await Promise.all([first, second])
      expect(invoke.mock.calls.map(([, payload]) => payload.sec)).toEqual(expected)
      expect(getSong()?.hotCues?.map((cue) => cue.sec)).toEqual(expected)
    }
  )

  it('previews pending SET edits only on the matching row until the last write settles', async () => {
    const { hotCues, getSong } = createFixture('chosen')
    const row = { ...getSong()! }
    const preview = computed(() => resolveWaveformHotCues(row).map((cue) => cue.slot))
    expect(preview.value).toEqual([])
    invoke.mockResolvedValueOnce({ hotCues: [{ slot: 0, sec: 16.25 }] })
    invoke.mockRejectedValueOnce(new Error('write failed'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = hotCues.handleDeckHotCuePress('top', 0)
    expect(preview.value).toEqual([0])
    expect(resolveWaveformHotCues({ ...row, setItemId: 'another' })).toEqual([])
    expect(resolveWaveformHotCues({ ...row, filePath: 'other.mp3' })).toEqual([])
    const second = hotCues.handleDeckHotCuePress('top', 1)
    row.hotCues = [{ slot: 0, sec: 16.25 }]
    await first
    expect(preview.value).toEqual([0, 1])
    await second
    expect(preview.value).toEqual([0])
    invoke.mockRejectedValueOnce(new Error('delete failed'))
    const deletion = hotCues.handleDeckHotCueDelete('top', 0)
    expect(preview.value).toEqual([])
    await deletion
    expect(preview.value).toEqual([0])
  })

  it('keeps optimistic and confirmed Hot Cues on the selected SET occurrence', async () => {
    const { hotCues, setDeckSong, getSong } = createFixture('chosen')
    const filePath = getSong()!.filePath
    invoke.mockResolvedValue({ hotCues: [{ slot: 0, sec: 16.25 }] })
    await hotCues.handleDeckHotCuePress('top', 0)
    expect(invoke).toHaveBeenCalledWith(
      'song:set-hot-cue',
      expect.objectContaining({ filePath, setItemId: 'chosen' })
    )
    expect(setDeckSong.mock.calls.every(([deck]) => deck === 'top')).toBe(true)
    hotCues.handleSongHotCuesUpdated(null, { filePath, hotCues: [] })
    hotCues.handleSongHotCuesUpdated(null, { filePath, setItemId: 'other-set', hotCues: [] })
    expect(getSong()?.hotCues).toMatchObject([{ slot: 0, sec: 16.25 }])
    hotCues.handleSongHotCuesUpdated(null, { filePath, setItemId: 'chosen', hotCues: [] })
    expect(getSong()?.hotCues).toEqual([])
  })

  it('shows and enables recall of a newly set Hot Cue immediately while disk I/O is still pending', async () => {
    let resolveWrite!: (value: { filePath: string; hotCues: ISongHotCue[] }) => void
    invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveWrite = resolve
        })
    )

    const { hotCues, setDeckSong, recall, getSong } = createFixture()

    const writePromise = hotCues.handleDeckHotCuePress('top', 0)

    // Synchronously visible before IPC even starts or resolves:
    expect(getSong()?.hotCues).toEqual([
      expect.objectContaining({ slot: 0, sec: 16.25, label: 'A' })
    ])
    expect(setDeckSong).toHaveBeenCalledTimes(1)

    // Pressing the same Hot Cue slot while I/O is still in flight immediately recalls it:
    await hotCues.handleDeckHotCuePress('top', 0)
    expect(recall).toHaveBeenCalledTimes(1)
    expect(recall).toHaveBeenCalledWith('top', expect.objectContaining({ slot: 0, sec: 16.25 }))

    // Allow queued microtask to invoke IPC and resolve with matching persisted cues:
    await Promise.resolve()
    await Promise.resolve()
    expect(invoke).toHaveBeenCalledTimes(1)
    resolveWrite({
      filePath: 'D:\\Library\\track.mp3',
      hotCues: [{ slot: 0, sec: 16.25, label: 'A' }]
    })
    await writePromise

    // Identical persisted state does not trigger a redundant setDeckSong re-render:
    expect(setDeckSong).toHaveBeenCalledTimes(1)
  })

  it('serializes rapid multi-slot Hot Cue writes and shields optimistic slots from intermediate broadcasts', async () => {
    const pendingResolvers: Array<(value: { filePath: string; hotCues: ISongHotCue[] }) => void> =
      []
    invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingResolvers.push(resolve)
        })
    )

    const { hotCues, getSong } = createFixture()

    const firstWrite = hotCues.handleDeckHotCuePress('top', 0)
    const fixture = getSong()
    expect(fixture?.hotCues?.map((cue) => cue.slot)).toEqual([0])

    const secondWrite = hotCues.handleDeckHotCuePress('top', 1)
    expect(getSong()?.hotCues?.map((cue) => cue.slot)).toEqual([0, 1])

    await Promise.resolve()
    await Promise.resolve()
    expect(pendingResolvers).toHaveLength(1)

    // Stale intermediate broadcast with only slot 0 must not overwrite optimistic slot 1:
    hotCues.handleSongHotCuesUpdated(null, {
      filePath: 'D:\\Library\\track.mp3',
      hotCues: [{ slot: 0, sec: 16.25, label: 'A' }]
    })
    expect(getSong()?.hotCues?.map((cue) => cue.slot)).toEqual([0, 1])

    pendingResolvers[0]({
      filePath: 'D:\\Library\\track.mp3',
      hotCues: [{ slot: 0, sec: 16.25, label: 'A' }]
    })
    await firstWrite
    await Promise.resolve()
    await Promise.resolve()

    expect(pendingResolvers).toHaveLength(2)
    pendingResolvers[1]({
      filePath: 'D:\\Library\\track.mp3',
      hotCues: [
        { slot: 0, sec: 16.25, label: 'A' },
        { slot: 1, sec: 16.25, label: 'B' }
      ]
    })
    await secondWrite

    expect(getSong()?.hotCues?.map((cue) => cue.slot)).toEqual([0, 1])
  })

  it('rolls back optimistic Hot Cue if background persistence fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    invoke.mockRejectedValue(new Error('merge lock active'))

    const { hotCues, getSong } = createFixture()
    await hotCues.handleDeckHotCuePress('top', 2)

    expect(errorSpy).toHaveBeenCalled()
    expect(getSong()?.hotCues).toEqual([])
  })
})
