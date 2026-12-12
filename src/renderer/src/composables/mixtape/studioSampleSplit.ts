import {
  SAMPLE_MIN_LENGTH,
  roundSampleSec,
  sampleFades,
  readMixtapeSampleClips,
  type MixtapeSampleClip,
  type ArrangementChanges
} from '@shared/mixtapeSampleClips'

type Clip = MixtapeSampleClip
// Sample automation is addressed in source coordinates, so the two windows can
// keep the same warp, stem map and curves. Only the outer edges retain fades.
export function splitStudioSample(
  clip: Clip,
  at: number,
  length: number,
  lane: number
): ArrangementChanges | undefined {
  if (!Number.isFinite(at) || !Number.isFinite(length)) return
  const offset = roundSampleSec(at - clip.startSec)
  const remaining = roundSampleSec(length - offset)
  const fades = sampleFades(clip, length)
  if (
    offset < Math.max(SAMPLE_MIN_LENGTH, fades.fadeInSec) ||
    remaining < Math.max(SAMPLE_MIN_LENGTH, fades.fadeOutSec)
  )
    return
  const middle = roundSampleSec(clip.sourceStartSec + offset)
  const left = { ...clip, sourceEndSec: middle, laneIndex: lane }
  const right = {
    ...clip,
    id: crypto.randomUUID(),
    startSec: roundSampleSec(at),
    sourceStartSec: middle,
    laneIndex: lane
  }
  if (right.followOffsetSec !== undefined)
    right.followOffsetSec = roundSampleSec(right.followOffsetSec + offset)
  delete left.lastBeatEcho
  delete left.fadeOutSec
  delete left.fadeOutBend
  delete right.fadeInSec
  delete right.fadeInBend
  return {
    positions: [],
    samples: [
      { id: clip.id, before: clip, after: left },
      { id: right.id, before: null, after: right }
    ]
  }
}

function sameSourceAndProcessing(a: Clip, b: Clip) {
  function neutral(clip: Clip) {
    const normalized = readMixtapeSampleClips([clip])[0]
    if (!normalized) return
    const copy: Partial<Clip> = { ...normalized }
    for (const key of [
      'id',
      'laneIndex',
      'startSec',
      'sourceStartSec',
      'sourceEndSec',
      'followOffsetSec',
      'fadeInSec',
      'fadeOutSec',
      'fadeInBend',
      'fadeOutBend',
      'lastBeatEcho'
    ] as const)
      delete copy[key]
    return JSON.stringify(copy)
  }
  const first = neutral(a)
  return !!first && first === neutral(b)
}
export function joinStudioSamples(a: Clip, b: Clip, lane: number): ArrangementChanges | undefined {
  const length = roundSampleSec(a.sourceEndSec - a.sourceStartSec)
  if (
    a.id === b.id ||
    a.sourceEndSec !== b.sourceStartSec ||
    roundSampleSec(a.startSec + length) !== b.startSec ||
    a.lastBeatEcho ||
    a.fadeOutSec ||
    b.fadeInSec ||
    (a.followOffsetSec === undefined ? undefined : roundSampleSec(a.followOffsetSec + length)) !==
      b.followOffsetSec ||
    !sameSourceAndProcessing(a, b)
  )
    return
  const joined = { ...a, sourceEndSec: b.sourceEndSec, laneIndex: lane }
  if (b.fadeOutSec) joined.fadeOutSec = b.fadeOutSec
  if (b.fadeOutBend) joined.fadeOutBend = b.fadeOutBend
  if (b.lastBeatEcho) joined.lastBeatEcho = true
  return {
    positions: [],
    samples: [
      { id: a.id, before: a, after: joined },
      { id: b.id, before: b, after: null }
    ]
  }
}
