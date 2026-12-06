import { mergeTrackRanges } from '@shared/mixtapeVocalOnly'
import { ECHO_TAPS, type EchoOut } from '@shared/mixtapeEchoOut'
import {
  resolveTransportEntryPlaybackRate,
  resolveTransportEntryTimeMap
} from './timelineTransportPlaybackRate'
import type { TransportEntry } from './timelineTransportAudioData'

// Schedule each delay tap as a voice reading the outgoing beat. A seek into the tail
// therefore hears the same echoes as continuous playback, without warming a delay line.
export function echoEntries(source: TransportEntry, trackStart: number, ranges: EchoOut[]) {
  const result: TransportEntry[] = []
  const map = resolveTransportEntryTimeMap(source)
  for (const range of ranges) {
    if (range.startSec > source.trackDuration) continue
    const kind = range.kind
    if (kind === 'vocalEcho' && !source.stemAudioById?.vocal) continue
    if (kind === 'brake' || kind === 'reverb' || kind === 'roll') {
      const beat = Math.min(range.beatSec, range.startSec / (kind === 'roll' ? 2 : 1))
      const lead = beat * (kind === 'roll' ? 2 : 1)
      const startSec = trackStart + range.startSec - lead
      result.push({...source, trackId: kind + ':' + source.trackId + ':' + range.startSec,
        startSec, syncAnchorSec:startSec, localStartSec:range.startSec-lead,
        duration:lead + (kind === 'reverb' ? 2.4 : 0),
        exitRender: {kind, beat}, echoTap: {sourceId:source.trackId, level:1},
        pumpPoints:undefined, riserRanges:undefined, echoOuts:undefined, filterOuts:undefined})
      continue
    }
    const availableBeat = Math.min(range.startSec, range.beatSec)
    const local = range.startSec - availableBeat
    const sourceOffsetSec = map.mapLocalToSource(local)
    for (let tap = 0; tap < ECHO_TAPS; tap++) {
      const time = range.startSec + tap * range.beatSec
      const duration = availableBeat
      const startSec = trackStart + time
      result.push({
        ...source,
        ...(kind === 'vocalEcho' ? {stemAudioById:{vocal:source.stemAudioById!.vocal}, sampleClip:true as const} : {}),
        pumpPoints:undefined, riserRanges:undefined,
        echoOuts: undefined,
        filterOuts: undefined,
        echoTap: { sourceId: source.trackId, level: 0.5 ** (tap + 1) },
        trackId: `echo:${source.trackId}:${range.startSec}:${tap}`,
        startSec,
        syncAnchorSec: startSec,
        duration,
        localStartSec: local,
        sourceOffsetSec,
        sourceSegmentDuration: Math.max(0, source.sourceDuration - sourceOffsetSec),
        tempoRatio: resolveTransportEntryPlaybackRate(source, local)
      })
    }
  }
  return result
}

export function connectEchoOutput(
  entry: TransportEntry,
  source: AudioNode,
  destination: AudioNode
) {
  if (!entry.echoOuts?.length && !entry.echoTap) {
    source.connect(destination)
    return undefined
  }
  const gain = source.context.createGain()
  if (entry.echoTap) gain.gain.value = 0
  source.connect(gain)
  gain.connect(destination)
  return gain
}

export function scheduleEchoGain(
  entry: TransportEntry,
  node: GainNode | undefined,
  when: number,
  offset: number
) {
  if (!node) return
  const gain = node.gain
  if (entry.echoTap) {
    const level = entry.echoTap.level
    const ramp = Math.min(0.003, entry.duration / 2)
    const end = when + entry.duration - offset
    gain.setValueAtTime(
      level * Math.max(0, Math.min(1, offset / ramp, (entry.duration - offset) / ramp)),
      when
    )
    if (offset < ramp) gain.linearRampToValueAtTime(level, when + ramp - offset)
    if (offset < entry.duration - ramp) gain.setValueAtTime(level, end - ramp)
    gain.linearRampToValueAtTime(0, end)
    return
  }
  const local = entry.localStartSec + offset
  gain.setValueAtTime(1, when)
  const ranges = mergeTrackRanges((entry.echoOuts ?? []).map((r) => {
    const beats = r.kind === 'roll' ? 2 : r.kind === 'brake' || r.kind === 'reverb' ? 1 : 0
    return { startSec: Math.max(0, r.startSec - beats * r.beatSec), endSec: r.endSec }
  }))
  for (const [index, { startSec, endSec }] of ranges.entries()) {
    if (endSec <= local) continue
    if (startSec <= local) gain.setValueAtTime(0, when)
    else {
      const attack = Math.min(0.003, (startSec - (ranges[index - 1]?.endSec ?? 0)) / 2)
      gain.setValueAtTime(1, when + Math.max(0, startSec - local - attack))
      gain.linearRampToValueAtTime(0, when + startSec - local)
    }
    const end = when + endSec - local
    gain.setValueAtTime(0, end)
    const release = Math.min(0.003, ((ranges[index + 1]?.startSec ?? Infinity) - endSec) / 2)
    gain.linearRampToValueAtTime(1, end + release)
  }
}
