import type { DjStudioEdit, DjStudioTrack } from './mixtapeDjStudio'
import {
  readMixtapeSampleClips,
  roundSampleSec,
  type MixtapeSampleClip
} from './mixtapeSampleClips'
import { readSampleWarp, type SampleWarpPoint } from './mixtapeSampleWarp'
import { djStudioTransitionCurves } from './djStudioTransitionCurves'
import {
  clipAutomation,
  trackAutomationPoints,
  type AutomationWindow
} from './djStudioTrackAutomation'

const atBeat = (edit: DjStudioEdit, b: number) =>
  edit.beats[Math.min(edit.beats.length - 1, Math.max(0, Math.floor(b)))]

function compress(points: SampleWarpPoint[]) {
  const kept: SampleWarpPoint[] = []
  for (const c of points) {
    const a = kept.at(-2),
      b = kept.at(-1)
    if (
      a &&
      b &&
      Math.abs(
        b.source - (a.source + ((c.source - a.source) * (b.local - a.local)) / (c.local - a.local))
      ) < 0.000001
    )
      kept.pop()
    kept.push(c)
  }
  return kept
}

export function buildDjStudioArrangement(tracks: readonly DjStudioTrack[], makeId: () => string) {
  if (!tracks.length || tracks.some((t) => !t.audio || !t.edit)) return
  const edits = tracks.map((t) => t.edit!)
  const entry = edits.map((e, i) => (i === 0 ? 0 : e.entry))
  const starts = [0]
  for (let i = 0; i < edits.length - 1; i++) {
    const advance = edits[i].exit - entry[i]
    if (advance <= 0 || (i > 0 && advance < edits[i - 1].transition.beats)) return
    starts.push(starts[i] + advance)
  }
  const last = edits.length - 1
  const total = starts[last] + edits[last].beats.length - entry[last]
  if (!Number.isFinite(total) || total <= 0) return
  // Subdivide at all source beats and transition handles, including fractional cue positions.
  const boundaries = new Set<number>([0, total])
  for (const [i, e] of edits.entries()) {
    const end = Math.min(e.beats.length, i === last ? e.beats.length : e.exit + e.transition.beats)
    for (let b = Math.ceil(entry[i]); b <= end; b++) boundaries.add(starts[i] + b - entry[i])
    boundaries.add(starts[i])
    if (i < last)
      for (const f of [0, e.transition.rampStart, e.transition.rampEnd, 1])
        boundaries.add(starts[i + 1] + f * e.transition.beats)
  }
  const beats = [...boundaries].filter((b) => b >= 0 && b <= total).sort((a, b) => a - b)
  const clock = [0]
  let track = 0
  for (let k = 1; k < beats.length; k++) {
    const a = beats[k - 1],
      b = beats[k],
      mid = (a + b) / 2
    while (track < last && mid >= starts[track + 1]) track++
    const e = edits[track],
      prev = edits[track - 1],
      local = mid - starts[track]
    let step = atBeat(e, entry[track] + local).duration
    if (e.fixedTempo) step = 60 / e.fixedTempo
    else if (prev && local < prev.transition.beats) {
      const { beats: len, rampStart, rampEnd } = prev.transition
      const from = rampStart * len,
        to = rampEnd * len
      const tempo = (pos: number) =>
        prev.tempo +
        (e.tempo - prev.tempo) * Math.min(1, Math.max(0, (pos - from) / Math.max(1e-10, to - from)))
      const lo = tempo(a - starts[track]),
        hi = tempo(b - starts[track])
      step = Math.abs(hi - lo) < 1e-7 ? 60 / tempo(local) : (60 * Math.log(hi / lo)) / (hi - lo)
    }
    clock.push(clock[k - 1] + (b - a) * step)
  }
  function sec(beat: number) {
    let lo = 0,
      hi = beats.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1
      if (beats[mid] <= beat) lo = mid
      else hi = mid
    }
    return clock[lo] + ((clock[hi] - clock[lo]) * (beat - beats[lo])) / (beats[hi] - beats[lo])
  }
  const clips: MixtapeSampleClip[] = []
  for (const [i, e] of edits.entries()) {
    const audio = tracks[i].audio!,
      begin = entry[i]
    const end = i === last ? e.beats.length : Math.min(e.beats.length, e.exit + e.transition.beats)
    if (begin >= end || e.gain < -36 || e.gain > 12) return
    const global = (b: number) => starts[i] + b - begin
    const controls: Record<'volume' | 'low' | 'mid' | 'high', AutomationWindow[]> = {
      volume: [],
      low: [],
      mid: [],
      high: []
    }
    function addTransition(effect: DjStudioEdit, start: number, side: 0 | 1) {
      for (const [field, points] of Object.entries(djStudioTransitionCurves(effect, side))) {
        const dest = controls[field as keyof typeof controls]
        dest.push({
          start: sec(start),
          end: sec(start + effect.transition.beats),
          points: points.map((p) => ({ sec: sec(start + p.time), db: p.value }))
        })
      }
    }
    if (i) addTransition(edits[i - 1], starts[i], 1)
    if (i < last) addTransition(e, starts[i + 1], 0)
    const occurrence = makeId()
    const firstClip = clips.length
    let invalid = false
    let knots: SampleWarpPoint[] = []
    let sourceBeatStart = 0,
      sourceBeatEnd = 0,
      beatShift = 0
    const flush = () => {
      if (knots.length < 2) return
      const a = knots[0],
        b = knots[knots.length - 1],
        duration = roundSampleSec(b.local - a.local)
      if (duration < 0.05) return
      const offset = a.source
      const endLocal = offset + duration
      const length = endLocal + Math.max(0, audio.durationSec - b.source)
      const points = knots.map((k) => ({ local: k.local - a.local + offset, source: k.source }))
      if (offset > 0) points.unshift({ local: 0, source: 0 })
      if (audio.durationSec > b.source + 1e-7)
        points.push({
          local: points.at(-1)!.local + audio.durationSec - b.source,
          source: audio.durationSec
        })
      const compact = compress(points)
      const warped = compact.some((p) => Math.abs(p.local - p.source) > 0.00002)
      const warp = warped ? readSampleWarp(compact, length) : undefined
      if (warped && !warp) {
        invalid = true
        return
      }
      const clip: MixtapeSampleClip = {
        id: makeId(),
        trackId: '',
        kind: 'full',
        laneIndex: i % 2,
        externalSource: {
          filePath: audio.filePath,
          label: audio.title,
          chapter: { occurrence, artist: audio.artist },
          durationSec: length,
          ...(e.pitchSemitones && { pitchSemitones: e.pitchSemitones }),
          ...(warp && { warp })
        },
        gainDb: e.gain,
        startSec: roundSampleSec(a.local),
        sourceStartSec: roundSampleSec(offset),
        sourceEndSec: roundSampleSec(endLocal)
      }
      const clockBeats: number[] = []
      if (e.automation && Object.keys(e.automation).length) {
        let lo = 0,
          hi = beats.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (beats[mid] <= sourceBeatStart + beatShift) lo = mid + 1
          else hi = mid
        }
        for (let j = lo; j < beats.length && beats[j] < sourceBeatEnd + beatShift; j++)
          clockBeats.push(beats[j] - beatShift)
      }
      for (const field of ['volume', 'low', 'mid', 'high'] as const) {
        const base = trackAutomationPoints(
          e.automation?.[field] ?? [],
          field === 'volume',
          sourceBeatStart,
          sourceBeatEnd,
          clockBeats,
          (beat) => sec(beat + beatShift)
        )
        const pts = clipAutomation(base, controls[field], a.local, b.local, offset)
        if (pts.length) {
          if (field === 'volume') clip.volumePoints = pts
          else (clip.eqPoints ??= {})[field] = pts
        }
      }
      clips.push(clip)
    }
    for (let j = Math.floor(begin); j < Math.ceil(end); j++) {
      const beat = e.beats[j],
        left = Math.max(j, begin),
        right = Math.min(j + 1, end)
      const s = Math.max(0, beat.time + (left - j) * beat.duration),
        t = Math.min(audio.durationSec, beat.time + (right - j) * beat.duration)
      if (t <= s) continue
      const x = sec(global(j + (s - beat.time) / beat.duration)),
        y = sec(global(j + (t - beat.time) / beat.duration))
      const prev = knots.at(-1)
      if (
        prev &&
        (Math.abs(prev.source - s) > 0.002 || (j > 0 && beat.index !== e.beats[j - 1].index + 1))
      ) {
        flush()
        knots = []
      }
      if (!knots.length) {
        sourceBeatStart = beat.index + (s - beat.time) / beat.duration
        beatShift = global(j) - beat.index
        knots.push({ local: x, source: s })
      }
      sourceBeatEnd = beat.index + (t - beat.time) / beat.duration
      knots.push({ local: y, source: t })
    }
    flush()
    if (invalid || clips.length === firstClip) return
  }
  const valid = readMixtapeSampleClips(clips)
  if (!valid.length || valid.length !== clips.length) return
  const bpmEnvelope: { sec: number; bpm: number }[] = []
  for (let k = 1; k < clock.length; k++) {
    const bpm = Number(((60 * (beats[k] - beats[k - 1])) / (clock[k] - clock[k - 1])).toFixed(4))
    const previous = bpmEnvelope.at(-1)
    if (previous?.bpm === bpm) continue
    const sec = clock[k - 1]
    // The warp interpolates between beat anchors. Match its integral on the master ruler.
    if (previous && sec - previous.sec > 0.0003)
      bpmEnvelope.push({ sec: sec - 0.0002, bpm: previous.bpm })
    bpmEnvelope.push({ sec, bpm })
  }
  const bpmEnvelopeDurationSec = clock[clock.length - 1]
  bpmEnvelope.push({ sec: bpmEnvelopeDurationSec, bpm: bpmEnvelope[bpmEnvelope.length - 1].bpm })
  return { clips: valid, clock: { bpmEnvelope, bpmEnvelopeDurationSec, gridPhaseOffsetSec: 0 } }
}
