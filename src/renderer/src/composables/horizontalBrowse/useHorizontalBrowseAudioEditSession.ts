import { cueShiftBounds, offsetCues } from '@shared/cueShift'
import { cuePair, type CuePair } from '@shared/cueOwnership'
import { isSameMemoryCueIdentity, setSongActiveLoop } from '@shared/memoryCues'
import { computed, ref, watch, type Ref } from 'vue'
import type { ISongHotCue, ISongInfo, ISongMemoryCue } from 'src/types/globals'
import {
  projectAudioEditBeatGridMap,
  sliceAudioEditGrid,
  spliceAudioEditGrid,
  snapAudioEditSecToBeatGrid
} from '@shared/audioEditBeatGrid'
import {
  cloneAudioEditHotCues,
  cloneAudioEditMemoryCues,
  cloneAudioEditSongStructure,
  shiftAudioEditCuePointSec,
  shiftAudioEditLoopRange,
  shiftAudioEditSongStructure,
  shiftAudioEditTimedMarkers,
  type AudioEditLoopRange,
  type AudioEditTimelineMutation
} from '@shared/audioEditMarkers'
import {
  AUDIO_EDIT_EPSILON_SEC,
  AUDIO_EDIT_MAX_DURATION_SEC,
  cloneAudioEditClips,
  cloneAudioEditLoopGroup,
  createIdentityAudioEditClips,
  estimateAudioEditBeats,
  extractAudioEditRange,
  formatAudioEditClock,
  applyAudioEditInsertedRangesMutation,
  cloneAudioEditRanges,
  insertAudioEditClipsAt,
  isAudioEditRangeComplete,
  isIdentityAudioEditClips,
  normalizeAudioEditRange,
  resolveAudioEditPlanDuration,
  resolveLoopGroupEndPlanSec,
  shiftAudioEditRangeAfterInsertion,
  shiftAudioEditRangeAfterRemoval,
  wouldExceedAudioEditDuration,
  type AudioEditClip,
  type AudioEditLoopGroup,
  type AudioEditRange
} from '@shared/audioEditTimeline'
import { resolveUnifiedSongBeatGridSecAtBeatOrdinal } from '@shared/songBeatGridRuntime'
import {
  resolveSongBeatGridV2BeatOrdinalAtSec,
  createSongBeatGridMapV2FromFixedGrid,
  normalizeSongBeatGridMapV2,
  type SongBeatGridMapV2
} from '@shared/songBeatGridMapV2'
import type { SongStructureAnalysis } from '@shared/songStructure'

import { normalizePitchSemitones } from '@shared/keyDisplay'

type AudioEditSnapshot = {
  gridDraft: SongBeatGridMapV2 | null
  repeatedGrid: SongBeatGridMapV2 | null
  pitchSemitones: number
  clips: AudioEditClip[]
  insertedRanges: AudioEditRange[]
  selection: AudioEditRange | null
  pendingStartSec: number | null
  pendingEndSec: number | null
  loopGroup: AudioEditLoopGroup | null
  playheadSec: number
  hotCues: ISongHotCue[]
  memoryCues: ISongMemoryCue[]
  songStructure: SongStructureAnalysis | null
  loopRange: AudioEditLoopRange | null
  cuePointSec: number | null
  startBeatOrdinal: number | null
  endBeatOrdinal: number | null
}

type UseHorizontalBrowseAudioEditSessionParams = {
  song: Ref<ISongInfo | null>
  sourceDurationSec: { readonly value: number }
  playheadSec: Ref<number>
  isPlaying: Ref<boolean>
  quantizeEnabled?: { readonly value: boolean }
  resolveCuePointSec?: () => number | null
  resolveLoopRange?: () => AudioEditLoopRange | null
  onTimelineStructureChanged?: () => void
}

const cloneLoopRange = (range: AudioEditLoopRange | null) => (range ? { ...range } : null)

export const useHorizontalBrowseAudioEditSession = (
  params: UseHorizontalBrowseAudioEditSessionParams
) => {
  let clipSeq = 0
  const createId = () => {
    clipSeq += 1
    return `clip-${clipSeq}`
  }

  const pitchSemitones = ref(0)
  const checkpointPitch = ref(0)
  const clips = ref<AudioEditClip[]>([])
  const insertedRanges = ref<AudioEditRange[]>([])
  const checkpointInsertedRanges = ref<AudioEditRange[]>([])
  const selection = ref<AudioEditRange | null>(null)
  const pendingStartSec = ref<number | null>(null)
  const pendingEndSec = ref<number | null>(null)
  const clipboard = ref<AudioEditClip[]>([])
  const loopGroup = ref<AudioEditLoopGroup | null>(null)
  const checkpointClips = ref<AudioEditClip[]>([])
  const undoStack = ref<AudioEditSnapshot[]>([])
  const redoStack = ref<AudioEditSnapshot[]>([])
  const errorMessage = ref('')
  const lockedSourceDurationSec = ref(0)
  const hotCues = ref<ISongHotCue[]>([])
  const memoryCues = ref<ISongMemoryCue[]>([])
  const songStructure = ref<SongStructureAnalysis | null>(null)
  const loopRange = ref<AudioEditLoopRange | null>(null)
  const cuePointSec = ref<number | null>(null)
  const startBeatOrdinal = ref<number | null>(null)
  const endBeatOrdinal = ref<number | null>(null)
  const checkpointHotCues = ref<ISongHotCue[]>([])
  const checkpointMemoryCues = ref<ISongMemoryCue[]>([])
  // The source file has its own baseline. Undo, redo and saving a new version
  // can change the editing checkpoint without writing the source.
  let sourceCues = cuePair()
  const checkpointSongStructure = ref<SongStructureAnalysis | null>(null)
  const checkpointLoopRange = ref<AudioEditLoopRange | null>(null)
  const checkpointCuePointSec = ref<number | null>(null)
  let applyingSnapshot = false

  const incomingSourceDurationSec = computed(() =>
    Math.max(0, Number(params.sourceDurationSec.value) || 0)
  )
  const sourceDurationSec = computed(() =>
    lockedSourceDurationSec.value > AUDIO_EDIT_EPSILON_SEC
      ? lockedSourceDurationSec.value
      : incomingSourceDurationSec.value
  )
  const planDurationSec = computed(() => resolveAudioEditPlanDuration(clips.value))
  const hasEdits = computed(() => !isIdentityAudioEditClips(clips.value, sourceDurationSec.value))
  const isDirty = computed(() => {
    if (pitchSemitones.value !== checkpointPitch.value) return true
    const current = JSON.stringify({
      clips: clips.value.map((clip) => [clip.sourceStartSec, clip.sourceEndSec]),
      hotCues: hotCues.value,
      memoryCues: memoryCues.value
    })
    const saved = JSON.stringify({
      clips: checkpointClips.value.map((clip) => [clip.sourceStartSec, clip.sourceEndSec]),
      hotCues: checkpointHotCues.value,
      memoryCues: checkpointMemoryCues.value
    })
    return current !== saved
  })
  const completeSelection = computed(() =>
    isAudioEditRangeComplete(selection.value) ? selection.value : null
  )
  const selectionSummary = computed(() => {
    const range = completeSelection.value
    if (!range) return ''
    const durationSec = range.endSec - range.startSec
    const grid = resolveDisplayGrid()
    const start = resolveSongBeatGridV2BeatOrdinalAtSec(grid, planDurationSec.value, range.startSec)
    const end = resolveSongBeatGridV2BeatOrdinalAtSec(grid, planDurationSec.value, range.endSec)
    const beats =
      start !== null && end !== null
        ? Math.round(end - start)
        : estimateAudioEditBeats(durationSec, Number(params.song.value?.bpm) || 0)
    return `${beats} beats / ${formatAudioEditClock(durationSec)}`
  })

  // Before a local edit the grid follows incoming analysis. Undo can explicitly restore an empty grid.
  const gridDraft = ref<SongBeatGridMapV2 | null>()
  const checkpointGrid = ref<SongBeatGridMapV2 | null>()
  let clipboardGrid: SongBeatGridMapV2 | null = null
  let repeatedGrid: SongBeatGridMapV2 | null = null
  const sourceGrid = computed(() => {
    const song = params.song.value
    return (
      normalizeSongBeatGridMapV2(song?.beatGridMap, { allowSingleClip: true }) ??
      createSongBeatGridMapV2FromFixedGrid({
        bpm: song?.bpm,
        firstBeatMs: song?.firstBeatMs,
        downbeatBeatOffset: song?.downbeatBeatOffset ?? 0
      })
    )
  })
  const displayGrid = computed(() =>
    gridDraft.value !== undefined
      ? gridDraft.value
      : projectAudioEditBeatGridMap(sourceGrid.value, clips.value, sourceDurationSec.value)
  )
  const resolveDisplayGrid = () => displayGrid.value
  const gridDirty = computed(() => {
    if (gridDraft.value === undefined && checkpointGrid.value === undefined) return false
    const baseline =
      checkpointGrid.value !== undefined
        ? checkpointGrid.value
        : projectAudioEditBeatGridMap(
            sourceGrid.value,
            checkpointClips.value,
            sourceDurationSec.value
          )
    return displayGrid.value?.signature !== baseline?.signature
  })
  const gridBinding = {
    duration: () => planDurationSec.value,
    read: resolveDisplayGrid,
    write: (map: SongBeatGridMapV2 | null) => {
      if (displayGrid.value?.signature === map?.signature) return
      pushUndo()
      gridDraft.value = map
    }
  }

  const captureSnapshot = (): AudioEditSnapshot => ({
    gridDraft: displayGrid.value,
    repeatedGrid,
    pitchSemitones: pitchSemitones.value,
    clips: cloneAudioEditClips(clips.value),
    insertedRanges: cloneAudioEditRanges(insertedRanges.value),
    selection: selection.value ? { ...selection.value } : null,
    pendingStartSec: pendingStartSec.value,
    pendingEndSec: pendingEndSec.value,
    loopGroup: cloneAudioEditLoopGroup(loopGroup.value),
    playheadSec: params.playheadSec.value,
    hotCues: cloneAudioEditHotCues(hotCues.value),
    memoryCues: cloneAudioEditMemoryCues(memoryCues.value),
    songStructure: cloneAudioEditSongStructure(songStructure.value),
    loopRange: cloneLoopRange(loopRange.value),
    cuePointSec: cuePointSec.value,
    startBeatOrdinal: startBeatOrdinal.value,
    endBeatOrdinal: endBeatOrdinal.value
  })

  const applySnapshot = (snapshot: AudioEditSnapshot) => {
    applyingSnapshot = true
    gridDraft.value = snapshot.gridDraft
    repeatedGrid = snapshot.repeatedGrid
    pitchSemitones.value = snapshot.pitchSemitones
    clips.value = cloneAudioEditClips(snapshot.clips)
    insertedRanges.value = cloneAudioEditRanges(snapshot.insertedRanges)
    selection.value = snapshot.selection ? { ...snapshot.selection } : null
    pendingStartSec.value = snapshot.pendingStartSec
    pendingEndSec.value = snapshot.pendingEndSec
    loopGroup.value = cloneAudioEditLoopGroup(snapshot.loopGroup)
    params.playheadSec.value = snapshot.playheadSec
    hotCues.value = cloneAudioEditHotCues(snapshot.hotCues)
    memoryCues.value = cloneAudioEditMemoryCues(snapshot.memoryCues)
    songStructure.value = cloneAudioEditSongStructure(snapshot.songStructure)
    loopRange.value = cloneLoopRange(snapshot.loopRange)
    cuePointSec.value = snapshot.cuePointSec
    startBeatOrdinal.value = snapshot.startBeatOrdinal
    endBeatOrdinal.value = snapshot.endBeatOrdinal
    applyingSnapshot = false
    params.onTimelineStructureChanged?.()
  }

  const pushUndo = () => {
    undoStack.value = [...undoStack.value, captureSnapshot()]
    redoStack.value = []
  }

  const syncSelectionState = (range: AudioEditRange | null) => {
    selection.value = range ? { ...range } : null
    pendingStartSec.value = range?.startSec ?? null
    pendingEndSec.value = range?.endSec ?? null
  }

  const resolveBoundBeatOrdinal = (planSec: number | null) => {
    if (planSec === null) return null
    const durationSec = planDurationSec.value
    const grid = resolveDisplayGrid()
    const ordinal = resolveSongBeatGridV2BeatOrdinalAtSec(grid, durationSec, planSec)
    if (ordinal !== null) return ordinal
    const bpm = Number(params.song.value?.bpm) || 0
    if (!(bpm > 0)) return null
    const beatSec = 60 / bpm
    const firstBeatSec = Math.max(0, Number(params.song.value?.firstBeatMs) || 0) / 1000
    return Math.round((planSec - firstBeatSec) / beatSec)
  }

  const bindSelectionBeats = () => {
    startBeatOrdinal.value = resolveBoundBeatOrdinal(pendingStartSec.value)
    endBeatOrdinal.value = resolveBoundBeatOrdinal(pendingEndSec.value)
  }

  const canFollowIncomingDuration = () =>
    !isDirty.value &&
    undoStack.value.length === 0 &&
    redoStack.value.length === 0 &&
    (clips.value.length === 0 || isIdentityAudioEditClips(clips.value, sourceDurationSec.value))

  const canFollowIncomingFollowers = () =>
    !isDirty.value && undoStack.value.length === 0 && redoStack.value.length === 0

  const captureFollowersFromSong = () => {
    const song = params.song.value
    sourceCues = cuePair(song)
    hotCues.value = cloneAudioEditHotCues(song?.hotCues)
    memoryCues.value = cloneAudioEditMemoryCues(song?.memoryCues)
    songStructure.value = cloneAudioEditSongStructure(song?.songStructure)
    loopRange.value = cloneLoopRange(params.resolveLoopRange?.() ?? null)
    const cueSec = params.resolveCuePointSec?.()
    cuePointSec.value =
      typeof cueSec === 'number' && Number.isFinite(cueSec) ? Math.max(0, cueSec) : null
  }

  const storeCheckpointFollowers = () => {
    checkpointHotCues.value = cloneAudioEditHotCues(hotCues.value)
    checkpointMemoryCues.value = cloneAudioEditMemoryCues(memoryCues.value)
    checkpointSongStructure.value = cloneAudioEditSongStructure(songStructure.value)
    checkpointLoopRange.value = cloneLoopRange(loopRange.value)
    checkpointCuePointSec.value = cuePointSec.value
  }

  const syncFollowersFromSong = () => {
    if (!canFollowIncomingFollowers()) return
    captureFollowersFromSong()
    storeCheckpointFollowers()
  }

  const restoreCheckpointFollowers = () => {
    hotCues.value = cloneAudioEditHotCues(checkpointHotCues.value)
    memoryCues.value = cloneAudioEditMemoryCues(checkpointMemoryCues.value)
    songStructure.value = cloneAudioEditSongStructure(checkpointSongStructure.value)
    loopRange.value = cloneLoopRange(checkpointLoopRange.value)
    cuePointSec.value = checkpointCuePointSec.value
  }

  const resetForSong = () => {
    gridDraft.value = undefined
    checkpointGrid.value = undefined
    clipboardGrid = null
    repeatedGrid = null
    pitchSemitones.value = 0
    checkpointPitch.value = 0
    lockedSourceDurationSec.value = params.song.value?.filePath
      ? incomingSourceDurationSec.value
      : 0
    const identity = createIdentityAudioEditClips(sourceDurationSec.value, createId)
    clips.value = identity
    checkpointClips.value = cloneAudioEditClips(identity)
    insertedRanges.value = []
    checkpointInsertedRanges.value = []
    selection.value = null
    pendingStartSec.value = null
    pendingEndSec.value = null
    startBeatOrdinal.value = null
    endBeatOrdinal.value = null
    clipboard.value = []
    loopGroup.value = null
    undoStack.value = []
    redoStack.value = []
    errorMessage.value = ''
    captureFollowersFromSong()
    storeCheckpointFollowers()
  }

  const markGridCheckpoint = (savedGrid = displayGrid.value) => {
    checkpointGrid.value = savedGrid
  }

  const markCheckpoint = (savedGrid = displayGrid.value) => {
    gridDraft.value = savedGrid
    markGridCheckpoint(savedGrid)
    checkpointPitch.value = pitchSemitones.value
    checkpointClips.value = cloneAudioEditClips(clips.value)
    checkpointInsertedRanges.value = cloneAudioEditRanges(insertedRanges.value)
    storeCheckpointFollowers()
  }

  const discardToCheckpoint = () => {
    gridDraft.value = checkpointGrid.value
    pitchSemitones.value = checkpointPitch.value
    clips.value = cloneAudioEditClips(checkpointClips.value)
    insertedRanges.value = cloneAudioEditRanges(checkpointInsertedRanges.value)
    selection.value = null
    pendingStartSec.value = null
    pendingEndSec.value = null
    startBeatOrdinal.value = null
    endBeatOrdinal.value = null
    loopGroup.value = null
    undoStack.value = []
    redoStack.value = []
    errorMessage.value = ''
    restoreCheckpointFollowers()
  }

  const snapPlanSec = (planSec: number) => {
    const durationSec = planDurationSec.value
    const clamped = Math.max(0, Math.min(durationSec, planSec))
    const song = params.song.value
    return snapAudioEditSecToBeatGrid({
      planSec: clamped,
      durationSec,
      beatGridMap: resolveDisplayGrid(),
      bpm: gridDraft.value === null ? undefined : song?.bpm,
      firstBeatMs: song?.firstBeatMs
    })
  }

  const resolveSecFromBeatOrdinal = (ordinal: number | null) => {
    if (ordinal === null) return null
    const durationSec = planDurationSec.value
    const grid = resolveDisplayGrid()
    const fromGrid = resolveUnifiedSongBeatGridSecAtBeatOrdinal(grid, durationSec, ordinal)
    if (fromGrid !== null) return snapPlanSec(fromGrid)
    const bpm = Number(params.song.value?.bpm) || 0
    if (!(bpm > 0)) return null
    const beatSec = 60 / bpm
    const firstBeatSec = Math.max(0, Number(params.song.value?.firstBeatMs) || 0) / 1000
    return snapPlanSec(firstBeatSec + ordinal * beatSec)
  }

  const remapSelectionFromBeats = () => {
    const nextStart =
      pendingStartSec.value === null ? null : resolveSecFromBeatOrdinal(startBeatOrdinal.value)
    const nextEnd =
      pendingEndSec.value === null ? null : resolveSecFromBeatOrdinal(endBeatOrdinal.value)
    if (pendingStartSec.value !== null && nextStart === null) return
    if (pendingEndSec.value !== null && nextEnd === null) return
    if (nextStart !== null) pendingStartSec.value = nextStart
    if (nextEnd !== null) pendingEndSec.value = nextEnd
    if (nextStart === null || nextEnd === null) {
      selection.value = null
      errorMessage.value = ''
      return
    }
    const normalized = normalizeAudioEditRange(nextStart, nextEnd)
    if (!normalized) {
      selection.value = null
      errorMessage.value = 'same-bound'
      return
    }
    syncSelectionState(normalized)
    errorMessage.value = ''
  }

  const setPendingBound = (kind: 'start' | 'end') => {
    const snapped = snapPlanSec(params.playheadSec.value)
    if (kind === 'start') {
      pendingStartSec.value = snapped
      startBeatOrdinal.value = resolveBoundBeatOrdinal(snapped)
    } else {
      pendingEndSec.value = snapped
      endBeatOrdinal.value = resolveBoundBeatOrdinal(snapped)
    }
    if (pendingStartSec.value === null || pendingEndSec.value === null) {
      selection.value = null
      errorMessage.value = ''
      loopGroup.value = null
      return
    }
    const normalized = normalizeAudioEditRange(pendingStartSec.value, pendingEndSec.value)
    if (!normalized) {
      selection.value = null
      errorMessage.value = 'same-bound'
      loopGroup.value = null
      return
    }
    syncSelectionState(normalized)
    bindSelectionBeats()
    errorMessage.value = ''
    loopGroup.value = null
  }

  const clearSelection = () => {
    syncSelectionState(null)
    startBeatOrdinal.value = null
    endBeatOrdinal.value = null
    loopGroup.value = null
    errorMessage.value = ''
  }

  const setHotCue = (slot: number, sec = params.playheadSec.value) => {
    const safeSlot = Math.max(0, Math.floor(Number(slot)))
    const rawSec = Math.max(0, Math.min(planDurationSec.value, Number(sec) || 0))
    const safeSec = params.quantizeEnabled?.value ? snapPlanSec(rawSec) : rawSec
    pushUndo()
    hotCues.value = [
      ...hotCues.value.filter((cue) => cue.slot !== safeSlot),
      { slot: safeSlot, sec: safeSec }
    ].sort((left, right) => left.slot - right.slot)
    errorMessage.value = ''
    return true
  }

  const shiftCues = (ms: number) => {
    const bounds = cueShiftBounds([...hotCues.value, ...memoryCues.value], planDurationSec.value)
    if (!bounds || !Number.isSafeInteger(ms) || !ms || ms < bounds.minMs || ms > bounds.maxMs)
      return false
    pushUndo()
    hotCues.value = offsetCues(hotCues.value, ms)
    memoryCues.value = offsetCues(memoryCues.value, ms)
    errorMessage.value = ''
    return true
  }

  // A template is one marker edit. Keep all existing definitions (including unsaved
  // changes) verbatim even if the generated lists also contain their normalized forms.
  const applyCueBatch = (batch: { hotCues: ISongHotCue[]; memoryCues: ISongMemoryCue[] }) => {
    const hot = batch.hotCues.filter((next) => !hotCues.value.some((cue) => cue.slot === next.slot))
    const memory = batch.memoryCues.filter(
      (next) => !memoryCues.value.some((cue) => isSameMemoryCueIdentity(cue, next))
    )
    if (!hot.length && !memory.length) return false
    pushUndo()
    if (hot.length)
      hotCues.value = [...hotCues.value, ...cloneAudioEditHotCues(hot)].sort(
        (a, b) => a.slot - b.slot
      )
    if (memory.length)
      memoryCues.value = [...memoryCues.value, ...cloneAudioEditMemoryCues(memory)].sort(
        (a, b) => a.sec - b.sec
      )
    errorMessage.value = ''
    return true
  }

  const deleteHotCue = (slot: number) => {
    if (!hotCues.value.some((cue) => cue.slot === slot)) return false
    pushUndo()
    hotCues.value = hotCues.value.filter((cue) => cue.slot !== slot)
    errorMessage.value = ''
    return true
  }

  const setMemoryCue = (sec = params.playheadSec.value) => {
    const rawSec = Math.max(0, Math.min(planDurationSec.value, Number(sec) || 0))
    const safeSec = params.quantizeEnabled?.value ? snapPlanSec(rawSec) : rawSec
    pushUndo()
    memoryCues.value = [
      ...memoryCues.value.filter(
        (cue) => Boolean(cue.isLoop) || Math.abs(Number(cue.sec) - safeSec) > 0.0001
      ),
      { sec: safeSec }
    ].sort((left, right) => left.sec - right.sec)
    errorMessage.value = ''
    return true
  }

  const setActiveLoop = (sec: number, loopEndSec: number, activeLoop: boolean) => {
    const next = setSongActiveLoop(memoryCues.value, sec, loopEndSec, activeLoop)
    pushUndo()
    memoryCues.value = next
    errorMessage.value = ''
    return true
  }

  const deleteMemoryCue = (sec: number, identity?: { isLoop?: boolean; loopEndSec?: number }) => {
    const hasIdentity =
      identity !== undefined && (identity.isLoop !== undefined || identity.loopEndSec !== undefined)
    const targetIsLoop = Boolean(identity?.isLoop)
    const targetLoopEndSec = targetIsLoop ? Number(identity?.loopEndSec || 0) : 0
    const matchesTarget = (cue: ISongMemoryCue) => {
      if (Math.abs(Number(cue.sec) - sec) > 0.0001) return false
      if (!hasIdentity) return true
      const cueIsLoop = Boolean(cue.isLoop) && Number(cue.loopEndSec) > Number(cue.sec) + 0.0001
      if (cueIsLoop !== targetIsLoop) return false
      return !targetIsLoop || Math.abs(Number(cue.loopEndSec || 0) - targetLoopEndSec) <= 0.0001
    }
    if (!memoryCues.value.some(matchesTarget)) return false
    pushUndo()
    memoryCues.value = memoryCues.value.filter((cue) => !matchesTarget(cue))
    errorMessage.value = ''
    return true
  }

  const fail = (message: string) => {
    errorMessage.value = message
    return false
  }

  const applyTimelineFollowers = (mutation: AudioEditTimelineMutation, nextDurationSec: number) => {
    hotCues.value = shiftAudioEditTimedMarkers(hotCues.value, mutation)
    memoryCues.value = shiftAudioEditTimedMarkers(memoryCues.value, mutation)
    songStructure.value = shiftAudioEditSongStructure(
      songStructure.value,
      mutation,
      nextDurationSec
    )
    loopRange.value = shiftAudioEditLoopRange(loopRange.value, mutation)
    cuePointSec.value = shiftAudioEditCuePointSec(cuePointSec.value, mutation)
  }

  const mutateTimeline = (
    nextClips: AudioEditClip[],
    playheadSec: number,
    nextSelection: AudioEditRange | null,
    mutation: AudioEditTimelineMutation,
    insertedGrid: SongBeatGridMapV2 | null = null
  ) => {
    if (!nextClips.length) return fail('empty')
    const nextDurationSec = resolveAudioEditPlanDuration(nextClips)
    if (nextDurationSec > AUDIO_EDIT_MAX_DURATION_SEC) return fail('duration')
    const grid = resolveDisplayGrid()
    if (grid && (gridDraft.value || insertedGrid)) {
      gridDraft.value = spliceAudioEditGrid(grid, planDurationSec.value, mutation, insertedGrid)
    }
    clips.value = nextClips
    applyTimelineFollowers(mutation, nextDurationSec)
    insertedRanges.value = applyAudioEditInsertedRangesMutation(insertedRanges.value, mutation)
    if (isIdentityAudioEditClips(nextClips, sourceDurationSec.value)) {
      insertedRanges.value = []
    }
    syncSelectionState(nextSelection)
    bindSelectionBeats()
    params.playheadSec.value = Math.max(0, Math.min(nextDurationSec, playheadSec))
    errorMessage.value = ''
    params.onTimelineStructureChanged?.()
    return true
  }

  const copySelection = () => {
    const range = completeSelection.value
    if (!range) return false
    const extracted = extractAudioEditRange(clips.value, range, createId).extracted
    if (!extracted.length) return false
    clipboardGrid = sliceAudioEditGrid(resolveDisplayGrid(), planDurationSec.value, range)
    clipboard.value = extracted
    errorMessage.value = ''
    return true
  }

  const cutSelection = (updateClipboard: boolean) => {
    if (params.isPlaying.value) return fail('playing')
    const range = completeSelection.value
    if (!range) return false
    const playheadSec = params.playheadSec.value
    const extracted = extractAudioEditRange(clips.value, range, createId)
    if (!extracted.extracted.length) return false
    if (!extracted.remaining.length) return fail('empty')
    pushUndo()
    if (updateClipboard) {
      clipboardGrid = sliceAudioEditGrid(resolveDisplayGrid(), planDurationSec.value, range)
      clipboard.value = extracted.extracted
    }
    loopGroup.value = null
    return mutateTimeline(extracted.remaining, playheadSec, null, {
      kind: 'remove',
      range
    })
  }

  const pasteClipboard = () => {
    if (params.isPlaying.value) return fail('playing')
    if (!clipboard.value.length) return false
    const extra = resolveAudioEditPlanDuration(clipboard.value)
    if (wouldExceedAudioEditDuration(planDurationSec.value, extra)) return fail('duration')
    pushUndo()
    const insertSec = snapPlanSec(params.playheadSec.value)
    const next = insertAudioEditClipsAt(clips.value, insertSec, clipboard.value, createId)
    const nextSelection = shiftAudioEditRangeAfterInsertion(
      completeSelection.value,
      insertSec,
      extra
    )
    loopGroup.value = null
    return mutateTimeline(
      next,
      insertSec,
      nextSelection,
      {
        kind: 'insert',
        insertSec,
        durationSec: extra
      },
      clipboardGrid
    )
  }

  const applyLoop = () => {
    if (params.isPlaying.value) return fail('playing')
    const range = completeSelection.value
    if (!range) return false
    const extracted = extractAudioEditRange(clips.value, range, createId).extracted
    if (!extracted.length) return false
    const extra = resolveAudioEditPlanDuration(extracted)
    if (wouldExceedAudioEditDuration(planDurationSec.value, extra)) return fail('duration')
    pushUndo()
    const insertSec = snapPlanSec(range.endSec)
    const next = insertAudioEditClipsAt(clips.value, insertSec, extracted, createId)
    const nextSelection = shiftAudioEditRangeAfterInsertion(range, insertSec, extra)
    repeatedGrid = sliceAudioEditGrid(resolveDisplayGrid(), planDurationSec.value, range)
    loopGroup.value = {
      clips: cloneAudioEditClips(extracted),
      count: 1,
      insertPlanSec: insertSec
    }
    return mutateTimeline(
      next,
      insertSec,
      nextSelection,
      {
        kind: 'insert',
        insertSec,
        durationSec: extra
      },
      repeatedGrid
    )
  }

  const adjustLoopCount = (delta: -1 | 1) => {
    if (params.isPlaying.value) return fail('playing')
    const group = loopGroup.value
    if (!group) return false
    const nextCount = group.count + delta
    if (nextCount < 0) return false
    const piece = cloneAudioEditClips(group.clips)
    if (delta > 0) {
      const extra = resolveAudioEditPlanDuration(piece)
      if (wouldExceedAudioEditDuration(planDurationSec.value, extra)) return fail('duration')
      pushUndo()
      const insertSec = snapPlanSec(resolveLoopGroupEndPlanSec(group))
      const next = insertAudioEditClipsAt(clips.value, insertSec, piece, createId)
      const nextSelection = shiftAudioEditRangeAfterInsertion(
        completeSelection.value,
        insertSec,
        extra
      )
      loopGroup.value = { ...group, count: nextCount }
      return mutateTimeline(
        next,
        insertSec,
        nextSelection,
        {
          kind: 'insert',
          insertSec,
          durationSec: extra
        },
        repeatedGrid
      )
    }
    const removeStart = resolveLoopGroupEndPlanSec({
      ...group,
      count: Math.max(0, group.count - 1)
    })
    const removeEnd = resolveLoopGroupEndPlanSec(group)
    const range = normalizeAudioEditRange(removeStart, removeEnd)
    if (!range && nextCount === 0 && group.count === 1) {
      const fallback = normalizeAudioEditRange(
        group.insertPlanSec,
        resolveLoopGroupEndPlanSec(group)
      )
      if (!fallback) return false
      pushUndo()
      const extracted = extractAudioEditRange(clips.value, fallback, createId)
      const nextSelection = shiftAudioEditRangeAfterRemoval(completeSelection.value, fallback)
      loopGroup.value = { ...group, count: 0 }
      return mutateTimeline(extracted.remaining, fallback.startSec, nextSelection, {
        kind: 'remove',
        range: fallback
      })
    }
    if (!range) return false
    pushUndo()
    const extracted = extractAudioEditRange(clips.value, range, createId)
    const nextSelection = shiftAudioEditRangeAfterRemoval(completeSelection.value, range)
    loopGroup.value = { ...group, count: nextCount }
    return mutateTimeline(extracted.remaining, range.startSec, nextSelection, {
      kind: 'remove',
      range
    })
  }

  const undo = () => {
    if (params.isPlaying.value) return fail('playing')
    const snapshot = undoStack.value[undoStack.value.length - 1]
    if (!snapshot) return false
    const current = captureSnapshot()
    undoStack.value = undoStack.value.slice(0, -1)
    redoStack.value = [...redoStack.value, current]
    applySnapshot(snapshot)
    errorMessage.value = ''
    return true
  }

  const redo = () => {
    if (params.isPlaying.value) return fail('playing')
    const snapshot = redoStack.value[redoStack.value.length - 1]
    if (!snapshot) return false
    const current = captureSnapshot()
    redoStack.value = redoStack.value.slice(0, -1)
    undoStack.value = [...undoStack.value, current]
    applySnapshot(snapshot)
    errorMessage.value = ''
    return true
  }

  watch(
    [() => params.song.value?.filePath, () => params.song.value?.setItemId],
    () => {
      clipSeq = 0
      resetForSong()
    },
    { immediate: true }
  )

  watch(incomingSourceDurationSec, (durationSec, previousSec) => {
    if (!canFollowIncomingDuration()) return
    if (
      typeof previousSec === 'number' &&
      Math.abs(durationSec - previousSec) <= 0.05 &&
      clips.value.length > 0
    ) {
      return
    }
    resetForSong()
  })

  watch(
    () => [
      params.song.value?.hotCues,
      params.song.value?.memoryCues,
      params.song.value?.songStructure
    ],
    () => {
      syncFollowersFromSong()
    }
  )

  watch(
    () =>
      [
        displayGrid.value?.signature || '',
        clips.value.map((clip) => `${clip.sourceStartSec}:${clip.sourceEndSec}`).join('|')
      ] as const,
    ([gridSignature, clipsSignature], previous) => {
      if (applyingSnapshot) return
      if (!previous) {
        bindSelectionBeats()
        return
      }
      const previousClipsSignature = previous[1]
      if (clipsSignature !== previousClipsSignature) {
        bindSelectionBeats()
        return
      }
      if (gridSignature && gridSignature !== previous[0]) {
        remapSelectionFromBeats()
      }
    }
  )

  return {
    gridBinding,
    gridDirty,
    markGridCheckpoint,
    clips,
    insertedRanges,
    selection,
    pendingStartSec,
    pendingEndSec,
    clipboard,
    loopGroup,
    planDurationSec,
    pitchSemitones,
    setPitchSemitones(value: number) {
      const next = normalizePitchSemitones(value)
      if (next === pitchSemitones.value) return
      pushUndo()
      pitchSemitones.value = next
    },
    hasEdits,
    isDirty,
    completeSelection,
    selectionSummary,
    readSourceCues: () => sourceCues,
    markSourceCuesSaved(saved: CuePair) {
      sourceCues = cuePair(saved)
    },
    hotCues,
    memoryCues,
    songStructure,
    loopRange,
    cuePointSec,
    canUndo: computed(() => undoStack.value.length > 0),
    canRedo: computed(() => redoStack.value.length > 0),
    errorMessage,
    snapPlanSec,
    setPendingBound,
    clearSelection,
    shiftCues,
    applyCueBatch,
    setHotCue,
    deleteHotCue,
    setMemoryCue,
    setActiveLoop,
    deleteMemoryCue,
    copySelection,
    cutSelection,
    pasteClipboard,
    applyLoop,
    adjustLoopCount,
    undo,
    redo,
    markCheckpoint,
    discardToCheckpoint,
    syncFollowersFromSong,
    resetForSong
  }
}
