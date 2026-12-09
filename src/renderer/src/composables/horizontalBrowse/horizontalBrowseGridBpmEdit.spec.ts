import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridRuntimeV2
} from '@shared/songBeatGridMapV2'
import { buildLiteSongInfo } from '../../../../main/services/songInfoLite'
import { useHorizontalBrowseDynamicBeatGridEdit } from './useHorizontalBrowseDynamicBeatGridEdit'
import { createHorizontalBrowseDetailGridPersistence } from './horizontalBrowseDetailGridPersistence'
import { useHorizontalBrowseGridToolbar } from './useHorizontalBrowseGridToolbar'
import { cloneSongBeatGridMapForHorizontalBrowseWorker } from './horizontalBrowseRawWaveformWorkerGrid'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each([false, true])(
  'updates waveform beats and saves the tapped grid (segmented=%s)',
  async (segmented) => {
    vi.useFakeTimers()
    const song = buildLiteSongInfo('grid.wav')
    const first = { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 }
    const second = { ...first, startSec: 10, anchorSec: 10, bpm: 100 }
    const original = createSongBeatGridMapV2FromClips(
      segmented ? [first, second] : [first],
      'analysis',
      { allowSingleClip: true }
    )!
    song.beatGridMap = original
    const shared = {
      song: () => song,
      previewBeatGridMap: ref(original),
      previewBpm: ref(120),
      previewBpmInput: ref('120.00'),
      previewFirstBeatMs: ref(0),
      previewTimeBasisOffsetMs: ref(0),
      previewDownbeatBeatOffset: ref(0),
      bpmTapTimestamps: ref<number[]>([]),
      resolvePreviewDurationSec: () => 30
    }
    const persistence = createHorizontalBrowseDetailGridPersistence({
      ...shared,
      deferPersistToDisk: () => true
    })
    const edit = useHorizontalBrowseDynamicBeatGridEdit({
      ...shared,
      enabled: () => true,
      previewStartSec: ref(0),
      previewWrapRef: ref(null),
      resolveCurrentSec: () => 10,
      resolvePreviewAnchorSec: () => 10,
      resolveVisibleDurationSec: () => 4,
      clampPreviewStart: (sec) => sec,
      schedulePreviewDraw: vi.fn(),
      schedulePersistGridDefinition: persistence.schedulePersistGridDefinition
    })
    const toolbar = useHorizontalBrowseGridToolbar({
      ...shared,
      ...persistence,
      canAdjustGrid: ref(true),
      previewLoading: ref(false),
      metronomeEnabled: ref(false),
      metronomeVolumeLevel: ref(2),
      canToggleMetronome: ref(true),
      emitToolbarStateChange: vi.fn(),
      resolveDisplayGridBpm: () => 120,
      resolveSongFirstBeatMs: () => 0,
      resolveSongDownbeatBeatOffset: () => 0,
      resolveSongTimeBasisOffsetMs: () => 0,
      scheduleDraw: vi.fn(),
      handleSetDownbeatLineAtPlayhead: vi.fn(),
      handleGridShift: vi.fn(),
      handleMetronomeStateCycle: vi.fn(),
      applyBpmToActiveGridTarget: edit.setActiveGridBpm
    })
    const invoke = vi.fn()
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    toolbar.handlePreviewBpmTap()
    vi.advanceTimersByTime(400)
    toolbar.handlePreviewBpmTap()
    const workerMap = cloneSongBeatGridMapForHorizontalBrowseWorker(shared.previewBeatGridMap.value)
    const runtime = createSongBeatGridRuntimeV2(workerMap, 30)
    expect(shared.previewBpmInput.value).toBe('150.00')
    expect(runtime?.lines[1].sec).toBeCloseTo(0.4)
    if (segmented) {
      expect(workerMap?.clips[1]).toMatchObject({ startSec: 10, bpm: 125 })
      edit.createBoundaryAfterPlayhead()
      expect(shared.previewBpmInput.value).toBe('125.00')
      toolbar.handlePreviewBpmInputUpdate('90')
      expect(shared.previewBeatGridMap.value.clips.map((clip) => clip.bpm)).toEqual([150, 90])
    }
    vi.advanceTimersByTime(10_000)
    expect(persistence.shouldDeferSongGridSync()).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
    await persistence.persistGridDefinition(song.filePath)
    expect(invoke).toHaveBeenCalledWith(
      'mixtape:update-grid-definition',
      expect.objectContaining({
        filePath: song.filePath,
        beatGridMap: shared.previewBeatGridMap.value
      })
    )
    song.beatGridMap = invoke.mock.calls[0][1].beatGridMap
    edit.clearHistory()
    edit.syncFromSong()
    expect(shared.previewBpm.value).toBe(150)
    expect(persistence.resolvePreviewGridDirty()).toBe(false)
  }
)
