import {
  sampleFades,
  SAMPLE_STEM_GROUPS,
  SAMPLE_MIN_LENGTH,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { sampleEchoBeatSec } from './timelineBeatNavigation'
import { buildFlatMixEnvelope, dbToLinearGain } from './gainEnvelope'
import {
  resolveTransportEntryPlaybackRate,
  resolveTransportEntryTimeMap
} from './timelineTransportPlaybackRate'
import type { TransportEntry, TransportStemId } from './timelineTransportAudioData'
import type { MixtapeTrack } from './types'
import { sampleEffectsTailSec } from './timelineSampleEffects'

// A track's mix-out trims its timeline presence. Clips may still reference audio past it.
export function sampleSourceDuration(
  track: MixtapeTrack,
  durationOf: (track: MixtapeTrack) => number
) {
  return durationOf(track.mixOutSec ? { ...track, mixOutSec: undefined } : track)
}

export function sampleClipLength(clip: MixtapeSampleClip, trackDuration: number) {
  const length =
    Math.min(clip.externalSource?.durationSec ?? trackDuration, clip.sourceEndSec) -
    clip.sourceStartSec
  return length >= SAMPLE_MIN_LENGTH - 0.00001 ? length : 0
}

export function sampleAudibleLength(clip: MixtapeSampleClip, duration: number, bpm?: number) {
  const length = sampleClipLength(clip, duration)
  const tapTail =
    length && clip.lastBeatEcho ? 2 * sampleEchoBeatSec(clip.startSec + length, bpm) : 0
  return (
    length +
    Math.max(
      tapTail,
      sampleEffectsTailSec(clip.effects, clip.sourceStartSec, length, clip.startSec, bpm ?? 120)
    )
  )
}

export function samplePlaybackEntries(
  clip: MixtapeSampleClip,
  entry: TransportEntry,
  bpm?: number
): TransportEntry[] {
  if (!clip.lastBeatEcho) return [entry]
  const beat = sampleEchoBeatSec(entry.startSec + entry.duration, bpm)
  const duration = Math.min(entry.duration, beat)
  const offset = entry.duration - duration
  const local = entry.localStartSec + offset
  const sourceOffsetSec = resolveTransportEntryTimeMap(entry).mapLocalToSource(local)
  return [
    entry,
    ...[1, 2].map((tap) => {
      const startSec = entry.startSec + offset + tap * beat
      return {
        ...entry,
        trackId: `echo:${entry.trackId}:${tap}`,
        echoTap: { sourceId: entry.trackId, level: 0.5 ** tap },
        sampleEffects: undefined,
        effectTailSec: undefined,
        startSec,
        syncAnchorSec: startSec,
        duration,
        localStartSec: local,
        sourceOffsetSec,
        sampleFadeOffset: offset,
        sampleFadeDuration: entry.duration,
        sourceSegmentDuration: Math.max(0, entry.sourceDuration - sourceOffsetSec),
        tempoRatio: resolveTransportEntryPlaybackRate(entry, local)
      }
    })
  ]
}

export function resolveEntryStemIds(
  entry: TransportEntry,
  projectStems: TransportStemId[]
): TransportStemId[] {
  if (entry.originalOnly) return []
  return entry.sampleClip ? projectStems.filter((id) => entry.stemAudioById?.[id]) : projectStems
}

export function projectSampleClip(
  clip: MixtapeSampleClip,
  source: TransportEntry,
  stemMode = false
): TransportEntry | null {
  const duration = sampleClipLength(clip, source.trackDuration)
  const stemIds = clip.kind === 'full' ? [] : SAMPLE_STEM_GROUPS[clip.kind]
  const stemAudioById: TransportEntry['stemAudioById'] = {}
  const windowSource =
    stemIds.length && !stemIds.every((id) => source.stemAudioById?.[id])
      ? source.audioRef?.filePath
      : source.windowSource
  for (const stemId of stemIds) {
    const ref = windowSource
      ? { filePath: windowSource, stemId, decodeMode: 'browser' as const, audioBuffer: null }
      : source.stemAudioById?.[stemId]
    if (!ref) return null
    stemAudioById[stemId] = ref
  }
  const audioRef = clip.kind === 'full' ? source.audioRef : undefined
  if (audioRef && stemMode) stemAudioById.inst = { ...audioRef, stemId: 'inst' }
  const audio = audioRef ?? Object.values(stemAudioById)[0]
  if (!duration || !audio) return null
  const sourceOffsetSec = resolveTransportEntryTimeMap(source).mapLocalToSource(clip.sourceStartSec)
  return {
    ...source,
    sampleClip: true,
    rangeStems: false,
    rangeEq: false,
    studioStem: false,
    studioFx: undefined,
    windowSource: audioRef ? undefined : windowSource,
    replacementRanges: undefined,
    pumpPoints: undefined,
    riserRanges: undefined,
    echoOuts: undefined,
    filterOuts: undefined,
    sampleFilter: clip.filterPoints,
    sampleEq: clip.eqPoints,
    sampleVolume: clip.volumePoints,
    sampleEffects: clip.effects,
    effectTailSec: sampleEffectsTailSec(
      clip.effects,
      clip.sourceStartSec,
      duration,
      clip.startSec,
      source.bpm
    ),
    ...sampleFades(clip, duration),
    trackId: `sample:${clip.id}`,
    filePath: audio.filePath,
    audioRef: stemMode ? undefined : audioRef,
    stemAudioById: stemIds.length || stemMode ? stemAudioById : undefined,
    startSec: clip.startSec,
    syncAnchorSec: clip.startSec,
    duration,
    localStartSec: clip.sourceStartSec,
    baseLocalStartSec: 0,
    sourceOffsetSec,
    sourceSegmentDuration: Math.max(0, source.sourceDuration - sourceOffsetSec),
    tempoRatio: resolveTransportEntryPlaybackRate(source, clip.sourceStartSec),
    mixEnvelopes: {
      gain: buildFlatMixEnvelope('gain', source.trackDuration, dbToLinearGain(clip.gainDb))
    },
    mixEnvelopeSources: {},
    volumeMuteSegments: [],
    volumeMuteSegmentsSource: undefined
  }
}

export function buildSampleWaveform(
  clip: MixtapeSampleClip,
  source: TransportEntry,
  buffers: AudioBuffer[],
  bins = 144
) {
  const duration = sampleClipLength(clip, source.trackDuration)
  if (!duration) return []
  const { mapLocalToSource } = resolveTransportEntryTimeMap(source)
  const peaks: number[] = []
  const sources = buffers.map((buffer) => ({
    sampleRate: buffer.sampleRate,
    channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
  }))
  const channelCount = Math.max(0, ...sources.map((source) => source.channels.length))
  for (let bin = 0; bin < bins; bin++) {
    let peak = 0
    // Sample in rendered time so tempo ramps and repeated regions share the timeline's shape.
    for (let i = 0; i < 64; i++) {
      const local = clip.sourceStartSec + duration * ((bin + i / 64) / bins)
      const sec = mapLocalToSource(local) - (source.windowOrigin ?? 0)
      for (let ch = 0; ch < channelCount; ch++) {
        let sum = 0
        for (const source of sources) {
          const samples = source.channels[ch % source.channels.length]
          sum += samples[Math.floor(sec * source.sampleRate)] ?? 0
        }
        peak = Math.max(peak, Math.abs(sum))
      }
    }
    peaks.push(peak)
  }
  return peaks
}

export function sampleTimelineEnd(
  clips: readonly MixtapeSampleClip[],
  tracks: readonly MixtapeTrack[],
  durationOf: (track: MixtapeTrack) => number
) {
  if (!clips.length) return 0
  const byId = new Map(tracks.map((track) => [track.id, track]))
  return clips.reduce((max, clip) => {
    const track = byId.get(clip.trackId)
    const length = sampleAudibleLength(
      clip,
      track ? sampleSourceDuration(track, durationOf) : 0,
      track?.bpm
    )
    return length ? Math.max(max, clip.startSec + length) : max
  }, 0)
}
