import { LANE_GAP } from './constants'
import { STUDIO_SAMPLE_LANE_HEIGHT } from './studioTimelineGeometry'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { TransportEntry, TransportStemId } from './timelineTransportAudioData'
import { buildSampleWaveform } from './timelineSampleClips'
export type SampleView = 'full' | 'pair' | 'stems'
export const splitKinds = ['vocal', 'drums', 'bass', 'inst'] as const
export function sampleRowLayout(
  rows: readonly number[],
  placements: ReadonlyMap<string, number>,
  views: ReadonlyMap<string, SampleView>,
  fxId?: string
) {
  const expanded = new Map<number, number>()
  const fxRow = fxId ? placements.get(fxId) : undefined
  if (fxRow !== undefined) expanded.set(fxRow, 98)
  for (const [id, view] of views) {
    const row = placements.get(id)
    if (row === undefined || view === 'full') continue
    expanded.set(row, Math.max(expanded.get(row) ?? 0, view === 'pair' ? 62 : 94))
  }
  let top = 0,
    extra = 0
  const metrics = new Map<number, { top: number; height: number }>()
  for (const lane of rows) {
    const height = expanded.get(lane) ?? STUDIO_SAMPLE_LANE_HEIGHT
    metrics.set(lane, { top, height })
    extra += height - STUDIO_SAMPLE_LANE_HEIGHT
    top += height + LANE_GAP
  }
  return { metrics, extra }
}

export function waveformSources(clip: MixtapeSampleClip, split: boolean, inspect: boolean) {
  const kinds: TransportStemId[] = split
    ? ['inst', 'drums', 'bass']
    : inspect
      ? ['inst', 'drums']
      : []
  const clips = [
    split ? { ...clip, kind: 'vocal' as const } : clip,
    ...kinds.map((kind) => ({ ...clip, kind, id: clip.id + '-' + kind }))
  ]
  return { clips, kinds }
}

// Read each separated stem once. For the instrumental row sum the channels before measuring peaks.
export function splitSampleWaveform(
  clip: MixtapeSampleClip,
  sample: TransportEntry,
  bins: number,
  view: 'pair' | 'stems'
) {
  const rows: TransportStemId[][] =
    view === 'pair' ? [['vocal'], ['drums', 'bass', 'inst']] : splitKinds.map((kind) => [kind])
  return rows.flatMap((kinds) => {
    const buffers = kinds.map((kind) => {
      const buffer = sample.stemAudioById?.[kind]?.audioBuffer
      if (!buffer) throw Error('Missing sample stem: ' + kind)
      return buffer
    })
    return buildSampleWaveform(clip, sample, buffers, bins)
  })
}
