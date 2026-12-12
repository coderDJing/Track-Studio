import {
  roundSampleSec,
  STUDIO_INPUT_LANE,
  type ArrangementChanges,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'

export type SampleBounceMode = 'dry' | 'processed' | 'master'
export function bounceSources(clips: MixtapeSampleClip[], mode: SampleBounceMode) {
  return clips.map((clip) => {
    const source = { ...clip }
    // A dry bounce keeps the edit decisions (source, timing, cuts, stems and pitch).
    if (mode === 'dry') {
      source.gainDb = 0
      delete source.fadeInSec
      delete source.fadeOutSec
      delete source.fadeInBend
      delete source.fadeOutBend
      delete source.effects
      delete source.studioFxRanges
      delete source.studioFxBlocks
      delete source.studioVst
      delete source.volumePoints
      delete source.filterPoints
      delete source.eqPoints
      delete source.lastBeatEcho
      source.duckDb = 0
    }
    return source
  })
}

export function bouncedSample(
  clips: MixtapeSampleClip[],
  lane: number,
  filePath: string,
  durationSec: number,
  label: string
): MixtapeSampleClip {
  const first = clips.reduce((a, b) => (a.startSec <= b.startSec ? a : b))
  const input = clips.every((c) => c.laneIndex === STUDIO_INPUT_LANE)
  return {
    id: crypto.randomUUID(),
    trackId: '',
    kind: 'full',
    externalSource: { filePath, durationSec, label },
    startSec: first.startSec,
    sourceStartSec: 0,
    sourceEndSec: roundSampleSec(durationSec),
    gainDb: 0,
    laneIndex: input ? STUDIO_INPUT_LANE : lane,
    ...(input && first.duckDb !== undefined ? { duckDb: first.duckDb } : {})
  }
}
export function replaceBouncedSamples(
  clips: MixtapeSampleClip[],
  result: MixtapeSampleClip
): ArrangementChanges {
  return {
    positions: [],
    samples: [
      ...clips.map((before) => ({ id: before.id, before, after: null })),
      { id: result.id, before: null, after: result }
    ]
  }
}
