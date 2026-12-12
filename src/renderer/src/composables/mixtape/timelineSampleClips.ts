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
import { sampleVstWindow } from './studioSampleVst'
import { sampleFxAudio } from './studioSampleFx'
import { sampleEffectsTailSec } from './timelineSampleEffects'

// Group samples by the splice map that was audible when each one was copied.
export function sampleTrackSources(
  tracks: readonly MixtapeTrack[],
  samples: readonly MixtapeSampleClip[],
  overrides?: ReadonlyMap<string, MixtapeTrack>,
  trackIds?: ReadonlySet<string>
) {
  const byTrack = new Map<string, MixtapeSampleClip[]>()
  for (const clip of samples) {
    if (clip.externalSource) continue
    const list = byTrack.get(clip.trackId)
    if (list) list.push(clip)
    else byTrack.set(clip.trackId, [clip])
  }
  return tracks.flatMap((current) => {
    const track = overrides?.get(current.id) ?? current
    const clips = byTrack.get(track.id)
    const main = !trackIds || trackIds.has(track.id)
    if (!main && !clips) return []
    const groups = new Map<
      string,
      { track: MixtapeTrack; main: boolean; clips: MixtapeSampleClip[] }
    >()
    const key = JSON.stringify(track.studioCuts ?? [])
    if (main) groups.set(key, { track, main, clips: [] })
    for (const clip of clips ?? []) {
      const stamp = JSON.stringify(clip.sourceCuts ?? [])
      let group = groups.get(stamp)
      if (!group) {
        group = {
          track: stamp === key ? track : { ...track, studioCuts: clip.sourceCuts },
          main: false,
          clips: []
        }
        groups.set(stamp, group)
      }
      group.clips.push(clip)
    }
    return [...groups.values()]
  })
}

// A track's mix-out trims its timeline presence. Clips may still reference audio past it.
export function sampleSourceDuration(
  track: MixtapeTrack,
  durationOf: (track: MixtapeTrack) => number,
  clip: MixtapeSampleClip
) {
  return durationOf(
    track.mixOutSec || track.studioCuts?.length || clip.sourceCuts?.length
      ? { ...track, mixOutSec: undefined, studioCuts: clip.sourceCuts }
      : track
  )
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
      sampleFxAudio(clip, length, bpm)?.effectTailSec ?? 0,
      sampleEffectsTailSec(clip.effects, clip.sourceStartSec, length, clip.startSec, bpm ?? 120)
    )
  )
}

// Copied regions retain the source splice map, including silence between audio spans.
function splitSampleAroundGaps(entry: TransportEntry): TransportEntry[] {
  if (!entry.tempoSnapshot?.localCuts?.some((c) => c.gapSec) || !entry.playbackSequence)
    return [entry]
  const map = resolveTransportEntryTimeMap(entry)
  return entry.playbackSequence.segments.flatMap((s) => {
    const from = Math.max(entry.localStartSec, s.localStartSec)
    const to = Math.min(entry.localStartSec + entry.duration, s.localEndSec)
    if (to <= from) return []
    const offset = from - entry.localStartSec
    const sourceOffsetSec = map.mapLocalToSource(from)
    const startSec = entry.startSec + offset
    return [
      {
        ...entry,
        playbackSequence: undefined,
        sourceOffsetSec,
        startSec,
        syncAnchorSec: startSec,
        localStartSec: from,
        baseLocalStartSec: s.baseLocalStartSec + from - s.localStartSec,
        duration: to - from,
        sourceSegmentDuration: Math.max(0, s.sourceEndSec - sourceOffsetSec),
        sampleFadeOffset: (entry.sampleFadeOffset ?? 0) + offset,
        sampleFadeDuration: entry.sampleFadeDuration ?? entry.duration,
        tempoRatio: resolveTransportEntryPlaybackRate(entry, from)
      }
    ]
  })
}

export function samplePlaybackEntries(
  clip: MixtapeSampleClip,
  entry: TransportEntry,
  bpm?: number
): TransportEntry[] {
  if (!clip.lastBeatEcho) return splitSampleAroundGaps(entry)
  const beat = sampleEchoBeatSec(entry.startSec + entry.duration, bpm)
  const duration = Math.min(entry.duration, beat)
  const offset = entry.duration - duration
  const local = entry.localStartSec + offset
  const sourceOffsetSec = resolveTransportEntryTimeMap(entry).mapLocalToSource(local)
  return [
    ...splitSampleAroundGaps(entry),
    ...[1, 2].flatMap((tap) => {
      const startSec = entry.startSec + offset + tap * beat
      return splitSampleAroundGaps({
        ...entry,
        trackId: `echo:${entry.trackId}:${tap}`,
        echoTap: { sourceId: entry.trackId, level: 0.5 ** tap },
        sampleEffects: undefined,
        studioFx: undefined,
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
      })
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
  const fx = sampleFxAudio(clip, duration, source.bpm)
  const sourceOffsetSec = resolveTransportEntryTimeMap(source).mapLocalToSource(clip.sourceStartSec)
  return {
    ...source,
    sampleClip: true,
    pitchSemitones: clip.pitchSemitones ?? source.pitchSemitones,
    rangeStems: false,
    rangeEq: false,
    studioStem: false,
    studioFx: fx?.studioFx,
    studioVst: clip.studioVst?.length ? sampleVstWindow(clip, duration) : undefined,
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
    effectTailSec: Math.max(
      fx?.effectTailSec ?? 0,
      sampleEffectsTailSec(clip.effects, clip.sourceStartSec, duration, clip.startSec, source.bpm)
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
      if (
        source.tempoSnapshot?.localCuts?.some(
          (c) =>
            c.gapSec &&
            c.gapAtSec !== undefined &&
            local >= c.gapAtSec &&
            local < c.gapAtSec + c.gapSec
        )
      )
        continue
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
      track ? sampleSourceDuration(track, durationOf, clip) : 0,
      track?.bpm
    )
    return length ? Math.max(max, clip.startSec + length) : max
  }, 0)
}
