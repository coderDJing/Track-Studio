import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridRuntimeV2,
  normalizeSongBeatGridDownbeatBeatOffset,
  normalizeSongBeatGridMapV2,
  normalizeSongBeatGridV2Bpm,
  SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL,
  type SongBeatGridClipV2,
  type SongBeatGridLineV2,
  type SongBeatGridMapV2
} from './songBeatGridMapV2'
import type { StudioSourceGrid } from './mixtapeStudioSourceGrid'

const EPS = 0.000001
const MIN_BPM = 20
const MAX_BPM = 300
const MIN_BEAT_SEC = 60 / MAX_BPM
const MAX_BEAT_SEC = 60 / MIN_BPM
const NEAREST_LINE_TOLERANCE_SEC = 0.08
const SINGLE_BEAT_MAX_SHIFT_RATIO = 0.5

const roundSec = (value: number) => Number(value.toFixed(6))
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

const mod4 = (value: number) =>
  ((value % SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL) + SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL) %
  SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL

const beatInBarOf = (line: SongBeatGridLineV2, clip: SongBeatGridClipV2) =>
  mod4(line.clipBeatIndex - clip.downbeatBeatOffset)

const downbeatOffsetForLineAtAnchor = (line: SongBeatGridLineV2, clip: SongBeatGridClipV2) =>
  mod4(SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL - beatInBarOf(line, clip))

const wrapGrid = (
  base: StudioSourceGrid,
  clips: readonly SongBeatGridClipV2[],
  durationSec: number
): StudioSourceGrid | null => {
  const beatGridMap = createSongBeatGridMapV2FromClips(clips, 'manual', {
    durationSec,
    allowSingleClip: true,
    mergeContinuousClips: true
  })
  if (!beatGridMap) return null
  return base.timeBasisOffsetMs !== undefined
    ? { beatGridMap, timeBasisOffsetMs: base.timeBasisOffsetMs }
    : { beatGridMap }
}

const findNearestLineIndex = (lines: readonly SongBeatGridLineV2[], sourceSec: number): number => {
  let bestIndex = -1
  let bestDist = Number.POSITIVE_INFINITY
  for (let i = 0; i < lines.length; i += 1) {
    const dist = Math.abs(lines[i].sec - sourceSec)
    if (dist < bestDist) {
      bestDist = dist
      bestIndex = i
    }
  }
  return bestIndex >= 0 && bestDist <= NEAREST_LINE_TOLERANCE_SEC ? bestIndex : -1
}

export type InlineBeatDragBounds = {
  minDeltaSec: number
  maxDeltaSec: number
  prevBeatSpanSec: number | null
  nextBeatSpanSec: number | null
}

export function resolveSingleBeatDragBounds(
  grid: StudioSourceGrid,
  targetSourceSec: number,
  durationSec: number
): InlineBeatDragBounds | null {
  const runtime = createSongBeatGridRuntimeV2(grid.beatGridMap, durationSec)
  if (!runtime) return null
  const idx = findNearestLineIndex(runtime.lines, targetSourceSec)
  if (idx < 0) return null
  const current = runtime.lines[idx]
  const prev = idx > 0 ? runtime.lines[idx - 1] : null
  const next = idx + 1 < runtime.lines.length ? runtime.lines[idx + 1] : null

  const prevSpan = prev ? current.sec - prev.sec : null
  const nextSpan = next ? next.sec - current.sec : null

  let minSec = 0
  if (prev && prevSpan !== null) {
    const minByRatio = prev.sec + prevSpan * (1 - SINGLE_BEAT_MAX_SHIFT_RATIO)
    const minByMaxBpm = prev.sec + MIN_BEAT_SEC
    minSec = Math.max(minSec, minByRatio, minByMaxBpm)
    if (next) {
      minSec = Math.max(minSec, next.sec - MAX_BEAT_SEC)
    }
  } else if (next && nextSpan !== null) {
    minSec = Math.max(0, current.sec - nextSpan * SINGLE_BEAT_MAX_SHIFT_RATIO)
  }

  let maxSec = durationSec
  if (next && nextSpan !== null) {
    const maxByRatio = current.sec + nextSpan * SINGLE_BEAT_MAX_SHIFT_RATIO
    const maxByMaxBpm = next.sec - MIN_BEAT_SEC
    maxSec = Math.min(maxSec, maxByRatio, maxByMaxBpm)
    if (prev) {
      maxSec = Math.min(maxSec, prev.sec + MAX_BEAT_SEC)
    }
  } else if (prev && prevSpan !== null) {
    maxSec = Math.min(durationSec, current.sec + prevSpan * SINGLE_BEAT_MAX_SHIFT_RATIO)
  }

  if (maxSec <= minSec + EPS) return null
  return {
    minDeltaSec: roundSec(minSec - current.sec),
    maxDeltaSec: roundSec(maxSec - current.sec),
    prevBeatSpanSec: prevSpan,
    nextBeatSpanSec: nextSpan
  }
}

export function shiftWholeStudioGrid(
  grid: StudioSourceGrid,
  deltaSourceSec: number,
  durationSec: number
): StudioSourceGrid | null {
  if (!Number.isFinite(deltaSourceSec) || Math.abs(deltaSourceSec) < 0.0001) return null
  const map = normalizeSongBeatGridMapV2(grid.beatGridMap, { durationSec, allowSingleClip: true })
  if (!map || !map.clips.length) return null

  const nextClips: SongBeatGridClipV2[] = []
  for (let i = 0; i < map.clips.length; i += 1) {
    const clip = map.clips[i]
    if (i === 0) {
      nextClips.push({
        ...clip,
        startSec: 0,
        anchorSec: roundSec(clip.anchorSec + deltaSourceSec)
      })
      continue
    }
    const shiftedStart = roundSec(clip.startSec + deltaSourceSec)
    if (shiftedStart >= durationSec - EPS) break
    const prevStart = nextClips[nextClips.length - 1].startSec
    if (shiftedStart <= prevStart + EPS) {
      nextClips[nextClips.length - 1] = {
        ...clip,
        startSec: prevStart,
        anchorSec: roundSec(clip.anchorSec + deltaSourceSec)
      }
      continue
    }
    nextClips.push({
      ...clip,
      startSec: shiftedStart,
      anchorSec: roundSec(clip.anchorSec + deltaSourceSec)
    })
  }
  return wrapGrid(grid, nextClips, durationSec)
}

export function setStudioGridDownbeatAtSourceSec(
  grid: StudioSourceGrid,
  targetSourceSec: number,
  durationSec: number
): StudioSourceGrid | null {
  const runtime = createSongBeatGridRuntimeV2(grid.beatGridMap, durationSec)
  if (!runtime) return null
  const idx = findNearestLineIndex(runtime.lines, targetSourceSec)
  if (idx < 0) return null
  const target = runtime.lines[idx]
  if (target.level === 'downbeat') return null

  const nextClips = runtime.map.clips.map((clip, clipIndex) => {
    const firstLineInClip = runtime.lines.find((line) => line.clipIndex === clipIndex)
    if (!firstLineInClip) return clip
    const deltaFromDownbeat = mod4(firstLineInClip.beatOrdinal - target.beatOrdinal)
    const downbeatBeatOffset = normalizeSongBeatGridDownbeatBeatOffset(
      mod4(firstLineInClip.clipBeatIndex - deltaFromDownbeat)
    )
    if (downbeatBeatOffset === null) return clip
    return { ...clip, downbeatBeatOffset }
  })
  return wrapGrid(grid, nextClips, durationSec)
}

export function adjustStudioGridSingleBeat(
  grid: StudioSourceGrid,
  targetSourceSec: number,
  deltaSourceSec: number,
  durationSec: number
): StudioSourceGrid | null {
  if (!Number.isFinite(deltaSourceSec) || Math.abs(deltaSourceSec) < 0.0005) return null
  const runtime = createSongBeatGridRuntimeV2(grid.beatGridMap, durationSec)
  if (!runtime) return null
  const idx = findNearestLineIndex(runtime.lines, targetSourceSec)
  if (idx < 0) return null
  const bounds = resolveSingleBeatDragBounds(grid, targetSourceSec, durationSec)
  if (!bounds) return null

  const clampedDelta = clamp(deltaSourceSec, bounds.minDeltaSec, bounds.maxDeltaSec)
  if (Math.abs(clampedDelta) < 0.0005) return null

  const current = runtime.lines[idx]
  const prev = idx > 0 ? runtime.lines[idx - 1] : null
  const next = idx + 1 < runtime.lines.length ? runtime.lines[idx + 1] : null
  const newCurrentSec = roundSec(current.sec + clampedDelta)
  const map = runtime.map

  const currentOrigClip = map.clips[current.clipIndex]
  const currentOffset = downbeatOffsetForLineAtAnchor(current, currentOrigClip)

  const clips: SongBeatGridClipV2[] = []

  if (prev) {
    const prevOrigClip = map.clips[prev.clipIndex]
    const prevOffset = downbeatOffsetForLineAtAnchor(prev, prevOrigClip)
    const bpmBefore = normalizeSongBeatGridV2Bpm(60 / (newCurrentSec - prev.sec))
    if (!bpmBefore) return null

    for (const clip of map.clips) {
      if (clip.startSec < prev.sec - EPS) clips.push(clip)
    }
    if (prev.sec <= EPS) {
      clips.length = 0
      clips.push({
        startSec: 0,
        anchorSec: roundSec(prev.sec),
        bpm: bpmBefore,
        downbeatBeatOffset: prevOffset
      })
    } else {
      clips.push({
        startSec: roundSec(prev.sec),
        anchorSec: roundSec(prev.sec),
        bpm: bpmBefore,
        downbeatBeatOffset: prevOffset
      })
    }

    if (next) {
      const bpmAfter = normalizeSongBeatGridV2Bpm(60 / (next.sec - newCurrentSec))
      if (!bpmAfter) return null
      clips.push({
        startSec: newCurrentSec,
        anchorSec: newCurrentSec,
        bpm: bpmAfter,
        downbeatBeatOffset: currentOffset
      })
      const nextOrigClip = map.clips[next.clipIndex]
      const nextOffset = downbeatOffsetForLineAtAnchor(next, nextOrigClip)
      clips.push({
        startSec: roundSec(next.sec),
        anchorSec: roundSec(next.sec),
        bpm: nextOrigClip.bpm,
        downbeatBeatOffset: nextOffset
      })
      for (const clip of map.clips) {
        if (clip.startSec > next.sec + EPS) clips.push(clip)
      }
    } else {
      clips.push({
        startSec: newCurrentSec,
        anchorSec: newCurrentSec,
        bpm: currentOrigClip.bpm,
        downbeatBeatOffset: currentOffset
      })
    }
  } else if (next) {
    const bpmFirst = normalizeSongBeatGridV2Bpm(60 / (next.sec - newCurrentSec))
    if (!bpmFirst) return null
    clips.push({
      startSec: 0,
      anchorSec: newCurrentSec,
      bpm: bpmFirst,
      downbeatBeatOffset: currentOffset
    })
    const nextOrigClip = map.clips[next.clipIndex]
    const nextOffset = downbeatOffsetForLineAtAnchor(next, nextOrigClip)
    clips.push({
      startSec: roundSec(next.sec),
      anchorSec: roundSec(next.sec),
      bpm: nextOrigClip.bpm,
      downbeatBeatOffset: nextOffset
    })
    for (const clip of map.clips) {
      if (clip.startSec > next.sec + EPS) clips.push(clip)
    }
  } else {
    return shiftWholeStudioGrid(grid, clampedDelta, durationSec)
  }

  return wrapGrid(grid, clips, durationSec)
}

export function shiftStudioGridFromBeat(
  grid: StudioSourceGrid,
  targetSourceSec: number,
  deltaSourceSec: number,
  durationSec: number
): StudioSourceGrid | null {
  if (!Number.isFinite(deltaSourceSec) || Math.abs(deltaSourceSec) < 0.0005) return null
  const runtime = createSongBeatGridRuntimeV2(grid.beatGridMap, durationSec)
  if (!runtime) return null
  const idx = findNearestLineIndex(runtime.lines, targetSourceSec)
  if (idx < 0) return null
  if (idx === 0) return shiftWholeStudioGrid(grid, deltaSourceSec, durationSec)

  const current = runtime.lines[idx]
  const prev = runtime.lines[idx - 1]
  const minTarget = prev.sec + MIN_BEAT_SEC
  const maxTarget = Math.min(durationSec - 0.02, prev.sec + MAX_BEAT_SEC)
  if (maxTarget <= minTarget + EPS) return null

  const newCurrentSec = roundSec(clamp(current.sec + deltaSourceSec, minTarget, maxTarget))
  const actualDelta = roundSec(newCurrentSec - current.sec)
  if (Math.abs(actualDelta) < 0.0005) return null

  const map = runtime.map
  const prevOrigClip = map.clips[prev.clipIndex]
  const currentOrigClip = map.clips[current.clipIndex]
  const bridgeBpm = normalizeSongBeatGridV2Bpm(60 / (newCurrentSec - prev.sec))
  if (!bridgeBpm) return null

  const clips: SongBeatGridClipV2[] = []
  for (const clip of map.clips) {
    if (clip.startSec < prev.sec - EPS) clips.push(clip)
  }
  if (prev.sec <= EPS) {
    clips.length = 0
    clips.push({
      startSec: 0,
      anchorSec: roundSec(prev.sec),
      bpm: bridgeBpm,
      downbeatBeatOffset: downbeatOffsetForLineAtAnchor(prev, prevOrigClip)
    })
  } else {
    clips.push({
      startSec: roundSec(prev.sec),
      anchorSec: roundSec(prev.sec),
      bpm: bridgeBpm,
      downbeatBeatOffset: downbeatOffsetForLineAtAnchor(prev, prevOrigClip)
    })
  }

  clips.push({
    startSec: newCurrentSec,
    anchorSec: newCurrentSec,
    bpm: currentOrigClip.bpm,
    downbeatBeatOffset: downbeatOffsetForLineAtAnchor(current, currentOrigClip)
  })

  for (const clip of map.clips) {
    if (clip.startSec <= current.sec + EPS) continue
    const shiftedStart = roundSec(clip.startSec + actualDelta)
    if (shiftedStart >= durationSec - EPS) break
    if (shiftedStart <= clips[clips.length - 1].startSec + EPS) continue
    clips.push({
      ...clip,
      startSec: shiftedStart,
      anchorSec: roundSec(clip.anchorSec + actualDelta)
    })
  }

  return wrapGrid(grid, clips, durationSec)
}

export function setStudioGridFixedBpm(
  grid: StudioSourceGrid,
  bpmInput: number,
  anchorSourceSec: number,
  durationSec: number
): StudioSourceGrid | null {
  const bpm = normalizeSongBeatGridV2Bpm(bpmInput)
  if (bpm === null || bpm < MIN_BPM || bpm > MAX_BPM) return null
  const runtime = createSongBeatGridRuntimeV2(grid.beatGridMap, durationSec)
  if (!runtime) return null
  const idx = findNearestLineIndex(runtime.lines, anchorSourceSec)
  const target = idx >= 0 ? runtime.lines[idx] : runtime.lines[0]
  const origClip = runtime.map.clips[target.clipIndex]
  const downbeatBeatOffset = downbeatOffsetForLineAtAnchor(target, origClip)

  const clip: SongBeatGridClipV2 = {
    startSec: 0,
    anchorSec: roundSec(target.sec),
    bpm,
    downbeatBeatOffset
  }
  return wrapGrid(grid, [clip], durationSec)
}

export function inspectStudioBeatAtSourceSec(
  beatGridMap: SongBeatGridMapV2 | null | undefined,
  targetSourceSec: number,
  durationSec: number
): {
  line: SongBeatGridLineV2
  beatInBar: number
  barNumber: number
  bpm: number
  isDynamic: boolean
} | null {
  const runtime = createSongBeatGridRuntimeV2(beatGridMap, durationSec)
  if (!runtime) return null
  const idx = findNearestLineIndex(runtime.lines, targetSourceSec)
  if (idx < 0) return null
  const line = runtime.lines[idx]
  const clip = runtime.map.clips[line.clipIndex]
  const beatInBar = beatInBarOf(line, clip)
  let downbeatCount = 0
  for (let i = 0; i <= idx; i += 1) {
    if (runtime.lines[i].level === 'downbeat') downbeatCount += 1
  }
  return {
    line,
    beatInBar: beatInBar + 1,
    barNumber: Math.max(1, downbeatCount),
    bpm: line.bpm,
    isDynamic: runtime.map.clips.length > 1
  }
}
