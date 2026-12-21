import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ISongHotCue, ISongInfo } from 'src/types/globals'
import { useHorizontalBrowseDeckHotCues } from './useHorizontalBrowseDeckHotCues'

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

  const createFixture = (setItemId?: string) => {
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
      resolveDeckMarkerPlacementSec: () => placementSec,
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
