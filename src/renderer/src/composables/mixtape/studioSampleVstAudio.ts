import type { TransportEntry } from './timelineTransportAudioData'
import { resolveTransportEntryTimeMap } from './timelineTransportPlaybackRate'
import { createTrackTimeMapFromSnapshotPayload } from './trackTimeMapFactory'
import { mapPlaybackSequenceLocalToPlanSec } from './timelineTransportPlaybackSequence'
import { mapSampleVst } from './studioSampleVst'
import type { VstSlot } from '@shared/mixtapeVst'

// Process just the clip's own input, concatenating only the occurrences that
// intersect it. This prevents echo history from leaking across a trim and lets
// two occurrences of the same source frame have different automation.
export function sampleVstPlan(entry: TransportEntry) {
  const sequence =
    entry.playbackSequence?.segments && entry.playbackSequence.segments.length > 1
      ? entry.playbackSequence
      : undefined
  const map = sequence
    ? createTrackTimeMapFromSnapshotPayload({
        ...entry.tempoSnapshot,
        durationSec: entry.tempoSnapshot.baseDurationSec,
        localCuts: undefined,
        loopSegments: undefined,
        loopSegment: undefined
      })
    : resolveTransportEntryTimeMap(entry)
  const position = (localSec: number) =>
    sequence
      ? mapPlaybackSequenceLocalToPlanSec({
          localSec,
          sequence,
          mapBaseLocalToSource: map.mapLocalToSource
        })
      : map.mapLocalToSource(localSec)
  const left = entry.localStartSec - (entry.sampleFadeOffset ?? 0)
  const length = entry.sampleFadeDuration ?? entry.duration
  const from = position(left),
    until = position(left + length)
  if (!(until > from)) throw Error('Invalid VST3 sample window')
  const pieces = sequence
    ? sequence.segments.flatMap((segment) => {
        const start = Math.max(from, segment.planStartSec),
          end = Math.min(until, segment.planEndSec)
        if (end <= start) return []
        return [
          {
            source: segment.sourceStartSec + start - segment.planStartSec,
            start: start - from,
            end: end - from
          }
        ]
      })
    : [{ source: from, start: 0, end: until - from }]
  function slice(source: AudioBuffer) {
    const rate = source.sampleRate
    const out = new AudioBuffer({
      sampleRate: rate,
      numberOfChannels: source.numberOfChannels,
      length: Math.max(1, Math.round((until - from) * rate))
    })
    for (const piece of pieces) {
      const at = Math.round(piece.start * rate)
      const count = Math.round(piece.end * rate) - at
      const origin = Math.round((piece.source - (entry.windowOrigin ?? 0)) * rate)
      const skip = Math.max(0, -origin)
      if (count <= skip) continue
      for (let ch = 0; ch < source.numberOfChannels; ch++) {
        const input = source.getChannelData(ch)
        out.getChannelData(ch).set(input.subarray(origin + skip, origin + count), at + skip)
      }
    }
    return out
  }
  const sec = (relative: number) => position(left + relative) - from
  return { slice, sec, offset: (elapsed: number) => position(entry.localStartSec + elapsed) - from }
}

export function prepareSampleVstEntry(entry: TransportEntry) {
  if (!entry.sampleClip || !entry.studioVst?.length || entry.sampleVstOffset) return entry
  // Vocal-only echoes of full tracks use sample routing but retain song coordinates.
  if (entry.echoTap && entry.sampleFadeDuration === undefined) return entry
  const plan = sampleVstPlan(entry)
  function copy<T extends { audioBuffer: AudioBuffer | null }>(ref: T) {
    return ref.audioBuffer ? { ...ref, audioBuffer: plan.slice(ref.audioBuffer) } : ref
  }
  const out: TransportEntry = {
    ...entry,
    audioRef: entry.audioRef ? copy(entry.audioRef) : undefined,
    playbackSequence: undefined,
    windowOrigin: undefined,
    sampleVstOffset: plan.offset,
    sourceOffsetSec: plan.offset(0),
    sourceSegmentDuration: plan.offset(entry.duration) - plan.offset(0),
    studioVst: mapSampleVst(entry.studioVst, plan.sec),
    sampleVstLanes: (slots: VstSlot[]) => mapSampleVst(slots, plan.sec)
  }
  if (entry.stemAudioById) {
    out.stemAudioById = { ...entry.stemAudioById }
    for (const ref of Object.values(entry.stemAudioById))
      if (ref) out.stemAudioById[ref.stemId] = copy(ref)
  }
  return out
}
