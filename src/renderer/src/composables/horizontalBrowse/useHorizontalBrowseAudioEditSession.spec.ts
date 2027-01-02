import { describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { useHorizontalBrowseAudioEditSession } from './useHorizontalBrowseAudioEditSession'

import { createSongBeatGridMapV2FromClips } from '@shared/songBeatGridMapV2'
import { useHorizontalBrowseDynamicBeatGridEdit } from './useHorizontalBrowseDynamicBeatGridEdit'

const createSession = (overrides?: Partial<ISongInfo>) => {
  const song = ref({
    filePath: 'D:\\music\\track.wav',
    bpm: 60,
    firstBeatMs: 0,
    hotCues: [{ slot: 0, sec: 3 }],
    memoryCues: [{ sec: 8 }],
    ...overrides
  } as unknown as ISongInfo)
  const sourceDurationSec = ref(10)
  const playheadSec = ref(0)
  const isPlaying = ref(false)
  const quantizeEnabled = ref(true)
  return {
    song,
    playheadSec,
    isPlaying,
    quantizeEnabled,
    session: useHorizontalBrowseAudioEditSession({
      song,
      sourceDurationSec,
      playheadSec,
      isPlaying,
      quantizeEnabled
    })
  }
}

describe('useHorizontalBrowseAudioEditSession', () => {
  it('switches Active Loop as a single undoable edit without touching the source', () => {
    const cues = [
      { sec: 1, loopEndSec: 2, isLoop: true, activeLoop: true },
      { sec: 3, loopEndSec: 4, isLoop: true, activeLoop: false }
    ]
    const { session } = createSession({ memoryCues: cues })
    session.setActiveLoop(3, 4, true)
    expect(session.memoryCues.value.map((point) => point.activeLoop)).toEqual([false, true])
    expect(session.readSourceCues().memoryCues).toMatchObject(cues)
    expect(session.undo()).toBe(true)
    expect(session.memoryCues.value).toMatchObject(cues)
  })
  it('keeps the source Cue baseline separate from draft, history and new versions', async () => {
    const { song, session } = createSession()
    song.value.hotCues = [{ slot: 2, sec: 5 }]
    await nextTick()
    const original = session.readSourceCues()
    expect(original.hotCues).toMatchObject([{ slot: 2, sec: 5 }])
    expect(() => structuredClone(original)).not.toThrow()
    session.setMemoryCue(3)
    song.value.hotCues = []
    await nextTick()
    expect(session.readSourceCues()).toEqual(original)
    expect(session.undo()).toBe(true)
    song.value.memoryCues = []
    await nextTick()
    expect(session.readSourceCues()).toEqual(original)
    expect(session.redo()).toBe(true)
    session.markCheckpoint() // A new version leaves the source untouched.
    expect(session.readSourceCues()).toEqual(original)
    session.markSourceCuesSaved({
      hotCues: session.hotCues.value,
      memoryCues: session.memoryCues.value
    })
    expect(session.undo()).toBe(true)
    expect(session.readSourceCues().memoryCues).toMatchObject([{ sec: 3 }, { sec: 8 }])
    song.value.filePath = 'next.wav'
    await nextTick()
    expect(session.readSourceCues()).toEqual({ hotCues: [], memoryCues: [] })
  })

  it('applies the selected hot and memory template cues as one undoable marker edit', () => {
    const { session } = createSession()
    const generated = { source: 'frkb-template', sec: 4, isLoop: true, loopEndSec: 6 }
    const hot = { ...generated, slot: 1, color: '#ffaa55', comment: 'Exit' }
    const batch = {
      hotCues: [{ slot: 0, sec: 1 }, hot],
      memoryCues: [{ sec: 8, comment: 'changed' }, generated]
    }
    expect(session.applyCueBatch(batch)).toBe(true)
    expect(session.applyCueBatch(batch)).toBe(false)
    expect(session.hotCues.value).toEqual([{ slot: 0, sec: 3 }, hot])
    expect(session.memoryCues.value).toEqual([generated, { sec: 8 }])
    expect(session.hasEdits.value).toBe(false)
    expect(session.isDirty.value).toBe(true)
    expect(session.undo()).toBe(true)
    expect(session.hotCues.value).toEqual([{ slot: 0, sec: 3 }])
    expect(session.memoryCues.value).toEqual([{ sec: 8 }])
    expect(session.canUndo.value).toBe(false)
    expect(session.isDirty.value).toBe(false)
    expect(session.redo()).toBe(true)
    expect(session.hotCues.value[1]).toEqual(hot)
    expect(session.memoryCues.value[0]).toEqual(generated)
    session.markCheckpoint()
    expect(session.isDirty.value).toBe(false)
  })

  it('shifts every saved cue and loop by the same milliseconds in one undo step', () => {
    const hot = { slot: 3, sec: 0.123, color: '#223344', comment: 'drop' }
    const loop = { sec: 8, isLoop: true, loopEndSec: 9.98, color: '#554433' }
    const { session } = createSession({ hotCues: [hot], memoryCues: [loop] })
    const originalHot = structuredClone({ ...session.hotCues.value[0] })
    const originalLoop = structuredClone({ ...session.memoryCues.value[0] })
    for (const ms of [-124, 21, 0, 0.5, NaN]) expect(session.shiftCues(ms)).toBe(false)
    expect(session.canUndo.value).toBe(false)
    expect(session.shiftCues(20)).toBe(true)
    expect(session.hotCues.value[0]).toEqual({ ...originalHot, sec: 0.143 })
    expect(session.memoryCues.value[0]).toEqual({ ...originalLoop, sec: 8.02, loopEndSec: 10 })
    expect(session.hasEdits.value).toBe(false)
    expect(session.isDirty.value).toBe(true)
    expect(session.undo()).toBe(true)
    expect(session.hotCues.value[0]).toEqual(originalHot)
    expect(session.memoryCues.value[0]).toEqual(originalLoop)
    expect(session.isDirty.value).toBe(false)
    expect(session.redo()).toBe(true)
    expect(session.memoryCues.value[0].loopEndSec).toBe(10)
  })

  it('checkpoints pitch-only edits and restores their pitch on undo, redo and discard', () => {
    const { session, playheadSec } = createSession()
    playheadSec.value = 4
    session.setPitchSemitones(-1)
    expect(session.hasEdits.value).toBe(false)
    expect(session.isDirty.value).toBe(true)
    expect(session.undo()).toBe(true)
    expect(session.pitchSemitones.value).toBe(0)
    expect(session.isDirty.value).toBe(false)
    expect(session.redo()).toBe(true)
    session.markCheckpoint()
    session.setPitchSemitones(0)
    expect(session.isDirty.value).toBe(true)
    session.discardToCheckpoint()
    expect(session.pitchSemitones.value).toBe(-1)
    expect(session.isDirty.value).toBe(false)
    expect(session.planDurationSec.value).toBe(10)
    session.resetForSong()
    expect(session.pitchSemitones.value).toBe(0)
  })

  it('keeps snapped bounds in the repeated clip occurrence under the playhead', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 1
    session.setPendingBound('start')
    playheadSec.value = 3
    session.setPendingBound('end')
    expect(session.copySelection()).toBe(true)

    playheadSec.value = 10
    expect(session.pasteClipboard()).toBe(true)
    session.clearSelection()
    playheadSec.value = 11.2
    session.setPendingBound('start')

    expect(session.pendingStartSec.value).toBe(11)
  })

  it('sorts reversed bounds and reports two bounds on the same beat', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 8
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    expect(session.completeSelection.value).toEqual({ startSec: 4, endSec: 8 })
    expect(session.pendingStartSec.value).toBe(4)
    expect(session.pendingEndSec.value).toBe(8)

    playheadSec.value = 4
    session.setPendingBound('end')
    expect(session.completeSelection.value).toBeNull()
    expect(session.errorMessage.value).toBe('same-bound')
  })

  it('keeps the internal clipboard when undoing a cut', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')

    expect(session.cutSelection(true)).toBe(true)
    expect(session.clipboard.value).toHaveLength(1)
    expect(session.undo()).toBe(true)
    expect(session.clipboard.value).toHaveLength(1)
    expect(session.planDurationSec.value).toBe(10)
  })

  it('keeps the playhead position when cutting unless the shorter timeline clamps it', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')

    expect(session.cutSelection(true)).toBe(true)
    expect(playheadSec.value).toBe(4)

    session.undo()
    playheadSec.value = 9
    expect(session.cutSelection(true)).toBe(true)
    expect(playheadSec.value).toBe(8)
  })

  it('sets and removes edit-session hot and memory cues at the edit playhead', () => {
    const { playheadSec, session } = createSession({ hotCues: [], memoryCues: [] })
    playheadSec.value = 3

    expect(session.setHotCue(2)).toBe(true)
    expect(session.hotCues.value).toEqual([{ slot: 2, sec: 3 }])
    expect(session.setMemoryCue()).toBe(true)
    expect(session.memoryCues.value).toEqual([{ sec: 3 }])
    expect(session.deleteHotCue(2)).toBe(true)
    expect(session.deleteMemoryCue(3)).toBe(true)
    expect(session.hotCues.value).toEqual([])
    expect(session.memoryCues.value).toEqual([])
  })

  it('allows cue markers to be changed while audio is playing', () => {
    const { playheadSec, isPlaying, session } = createSession({ hotCues: [], memoryCues: [] })
    playheadSec.value = 4.2
    isPlaying.value = true

    expect(session.setHotCue(1)).toBe(true)
    expect(session.setMemoryCue()).toBe(true)
    expect(session.hotCues.value).toEqual([{ slot: 1, sec: 4 }])
    expect(session.memoryCues.value).toEqual([{ sec: 4 }])
  })

  it('keeps a zero-count repeat group so plus can restore it', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    playheadSec.value = 6

    expect(session.applyLoop()).toBe(true)
    expect(session.adjustLoopCount(-1)).toBe(true)
    expect(session.loopGroup.value?.count).toBe(0)
    expect(session.planDurationSec.value).toBe(10)
    expect(session.adjustLoopCount(1)).toBe(true)
    expect(session.loopGroup.value?.count).toBe(1)
    expect(session.planDurationSec.value).toBe(12)
  })

  it('moves cues with a cut using half-open bounds and does not copy them on paste', () => {
    const { playheadSec, session } = createSession()
    expect(session.hotCues.value.map((cue) => cue.sec)).toEqual([3])
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    expect(session.cutSelection(true)).toBe(true)
    expect(session.hotCues.value).toEqual([])
    expect(session.memoryCues.value.map((cue) => cue.sec)).toEqual([6])

    playheadSec.value = 8
    expect(session.pasteClipboard()).toBe(true)
    expect(session.hotCues.value).toEqual([])
    expect(session.memoryCues.value.map((cue) => cue.sec)).toEqual([6])
  })

  it('highlights only the inserted copy after paste or loop', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    expect(session.copySelection()).toBe(true)

    playheadSec.value = 8
    expect(session.pasteClipboard()).toBe(true)
    expect(session.insertedRanges.value).toEqual([{ startSec: 8, endSec: 10 }])

    playheadSec.value = 4
    expect(session.applyLoop()).toBe(true)
    expect(session.insertedRanges.value).toEqual([
      { startSec: 4, endSec: 6 },
      { startSec: 10, endSec: 12 }
    ])
    expect(session.adjustLoopCount(1)).toBe(true)
    expect(session.insertedRanges.value).toEqual([
      { startSec: 4, endSec: 8 },
      { startSec: 12, endSec: 14 }
    ])
  })

  it('highlights the looped copy instead of the merged remainder', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    playheadSec.value = 4
    expect(session.applyLoop()).toBe(true)
    expect(session.planDurationSec.value).toBe(12)
    expect(session.insertedRanges.value).toEqual([{ startSec: 4, endSec: 6 }])
  })

  it('pastes at the playhead even when it sits inside the selection', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 6
    session.setPendingBound('end')
    expect(session.copySelection()).toBe(true)
    playheadSec.value = 4
    expect(session.pasteClipboard()).toBe(true)
    expect(session.planDurationSec.value).toBe(14)
    expect(session.insertedRanges.value).toEqual([{ startSec: 4, endSec: 8 }])
    expect(playheadSec.value).toBe(4)
  })

  it('appends a repeat after the selection and ignores the playhead', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    playheadSec.value = 8
    expect(session.applyLoop()).toBe(true)
    expect(session.planDurationSec.value).toBe(12)
    expect(session.insertedRanges.value).toEqual([{ startSec: 4, endSec: 6 }])
    expect(playheadSec.value).toBe(4)
  })

  it('clears insert boxes when pasted audio restores the original song', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    expect(session.cutSelection(true)).toBe(true)
    expect(session.insertedRanges.value).toEqual([])

    playheadSec.value = 2
    expect(session.pasteClipboard()).toBe(true)
    expect(session.hasEdits.value).toBe(false)
    expect(session.insertedRanges.value).toEqual([])
  })

  it('restores insert boxes on undo', () => {
    const { playheadSec, session } = createSession()
    playheadSec.value = 2
    session.setPendingBound('start')
    playheadSec.value = 4
    session.setPendingBound('end')
    expect(session.copySelection()).toBe(true)
    playheadSec.value = 8
    expect(session.pasteClipboard()).toBe(true)
    expect(session.undo()).toBe(true)
    expect(session.insertedRanges.value).toEqual([])
  })

  it('snaps selection bounds to the exact beat-grid second', () => {
    const bpm = 128
    const beatSec = 60 / bpm
    const { playheadSec, session } = createSession({
      bpm,
      firstBeatMs: 0
    })
    playheadSec.value = beatSec + 0.001
    session.setPendingBound('start')
    expect(session.pendingStartSec.value).toBe(beatSec)
  })
})

it('edits, copies and restores individual grid segments in the audible timeline', () => {
  const first = { startSec: 0, anchorSec: 0, bpm: 60, downbeatBeatOffset: 0 }
  const source = createSongBeatGridMapV2FromClips(
    [first, { ...first, startSec: 6, anchorSec: 6, bpm: 120 }],
    'analysis'
  )!
  const { session, song, playheadSec } = createSession({ beatGridMap: source })
  const setRange = (start: number, end: number) => {
    session.clearSelection()
    playheadSec.value = start
    session.setPendingBound('start')
    playheadSec.value = end
    session.setPendingBound('end')
  }
  const previewBpm = ref(0)
  const edit = useHorizontalBrowseDynamicBeatGridEdit({
    enabled: () => true,
    usesTimelineGrid: () => true,
    song: () => song.value,
    previewBeatGridMap: computed({ get: session.gridBinding.read, set: session.gridBinding.write }),
    previewBpm,
    previewBpmInput: ref(''),
    previewFirstBeatMs: ref(0),
    previewDownbeatBeatOffset: ref(0),
    previewStartSec: ref(0),
    previewWrapRef: ref(null),
    resolveCurrentSec: () => playheadSec.value,
    resolvePreviewAnchorSec: () => playheadSec.value,
    resolvePreviewDurationSec: session.gridBinding.duration,
    resolveVisibleDurationSec: () => 10,
    clampPreviewStart: (sec) => sec,
    schedulePreviewDraw: vi.fn(),
    schedulePersistGridDefinition: vi.fn()
  })
  const segments = () =>
    session.gridBinding.read()?.clips.map(({ startSec, bpm }) => [startSec, bpm])
  setRange(0, 2)
  expect(session.cutSelection(false)).toBe(true)
  expect(segments()).toEqual([
    [0, 60],
    [4, 120]
  ])
  playheadSec.value = 4
  expect(edit.createBoundaryAfterPlayhead()).toBe(true)
  expect(previewBpm.value).toBe(120)
  expect(edit.setActiveGridBpm(90)).toBe(true)
  setRange(4, 8)
  expect(session.selectionSummary.value).toContain('6 beats')
  expect(session.copySelection()).toBe(true)
  expect(session.pasteClipboard()).toBe(true)
  expect(segments()).toEqual([
    [0, 60],
    [4, 90],
    [8, 90]
  ])
  playheadSec.value = 8
  expect(edit.createBoundaryAfterPlayhead()).toBe(true)
  expect(edit.setActiveGridBpm(150)).toBe(true)
  expect(segments()).toEqual([
    [0, 60],
    [4, 90],
    [8, 150]
  ])
  expect(session.undo()).toBe(true)
  expect(segments()).toEqual([
    [0, 60],
    [4, 90],
    [8, 90]
  ])
  expect(session.redo()).toBe(true)
  expect(segments()).toEqual([
    [0, 60],
    [4, 90],
    [8, 150]
  ])
  expect(song.value.beatGridMap).toEqual(source)
  session.discardToCheckpoint()
  expect(segments()).toEqual([
    [0, 60],
    [6, 120]
  ])
})

it('restores the previous grid on undo even after the saved grid comes back from the library', () => {
  const { session, song } = createSession()
  const oldGrid = session.gridBinding.read()!
  const savedGrid = createSongBeatGridMapV2FromClips([{ ...oldGrid.clips[0], bpm: 80 }], 'manual', {
    allowSingleClip: true
  })!
  session.gridBinding.write(savedGrid)
  session.markGridCheckpoint()
  song.value.beatGridMap = savedGrid
  expect(session.gridDirty.value).toBe(false)
  expect(session.undo()).toBe(true)
  expect(session.gridBinding.read()).toEqual(oldGrid)
  expect(session.gridDirty.value).toBe(true)
  session.discardToCheckpoint()
  expect(session.gridBinding.read()).toEqual(savedGrid)
  expect(session.gridDirty.value).toBe(false)
})

it('can undo creation of the first grid after saving it', () => {
  const { session, song } = createSession({ bpm: undefined })
  expect(session.gridBinding.read()).toBeNull()
  const saved = createSongBeatGridMapV2FromClips(
    [{ startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 }],
    'manual',
    { allowSingleClip: true }
  )!
  session.gridBinding.write(saved)
  session.markGridCheckpoint()
  song.value.beatGridMap = saved
  expect(session.undo()).toBe(true)
  expect(session.gridBinding.read()).toBeNull()
  expect(session.gridDirty.value).toBe(true)
  session.markGridCheckpoint()
  expect(session.gridDirty.value).toBe(false)
})
