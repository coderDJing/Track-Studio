import { connectRhythmFx } from './timelineRhythmFx'
import { sampleEqBands } from '@shared/mixtapeSampleClips'
import { visibleSampleVolume, sampleFilterHz } from '@shared/mixtapeSampleVolume'
import type { FilterOut } from '@shared/mixtapeFilterOut'
import { connectEchoOutput, scheduleEchoGain } from './timelineEchoOut'
import type { TransportEntry } from './timelineTransportAudioData'
import { connectSampleEffects } from './timelineSampleEffects'
import { createStudioFxNodes, connectStudioTransitionEcho } from './timelineStudioTransitionFx'
import { createTrackEq } from './timelineTrackEq'

export function connectTimelineTrackEffects(
  entry: TransportEntry,
  volume: GainNode,
  gain: GainNode,
  destination: AudioNode,
  eqDb?: Parameters<typeof createTrackEq>[2]
) {
  const context = volume.context
  const studio = createStudioFxNodes(entry, context)
  const filterInput = studio?.filter ?? volume
  studio?.filter?.connect(volume)
  const eq = eqDb ? createTrackEq(context, filterInput, eqDb) : undefined
  const eqInput = eq?.eqLow ?? filterInput
  studio?.pre?.connect(eqInput)
  volume.connect(gain)
  return {
    input: studio?.pre ?? eqInput,
    eq,
    outputEffects: connectTimelineOutput(entry, gain, destination, volume, studio)
  }
}

// Schedule relative to the currently playing section, including starts inside the sweep.
export function scheduleFilterOut(
  ranges: readonly FilterOut[],
  filter: BiquadFilterNode,
  gate: GainNode,
  when: number,
  local: number,
  trackDuration: number
) {
  const frequency = filter.frequency,
    gain = gate.gain
  const time = (sec: number) => when + sec - local
  const highHz = Math.min(2200, filter.context.sampleRate * 0.45)
  frequency.setValueAtTime(0, when)
  gain.setValueAtTime(1, when)
  for (const range of ranges) {
    const { startSec, cutSec, endSec } = range
    const terminal = endSec >= trackDuration - 0.0001
    if (endSec <= local && !terminal) continue
    const ramp = Math.min(0.008, (cutSec - startSec) / 4)
    const opened = startSec + ramp,
      closing = cutSec - ramp
    if (local < cutSec) {
      if (local < opened) {
        const start = Math.max(startSec, local)
        frequency.setValueAtTime((25 * (start - startSec)) / ramp, time(start))
        frequency.linearRampToValueAtTime(25, time(opened))
      } else {
        frequency.setValueAtTime(25 * (highHz / 25) ** ((local - opened) / (cutSec - opened)), when)
      }
      frequency.exponentialRampToValueAtTime(highHz, time(cutSec))
      const from = Math.max(local, closing)
      gain.setValueAtTime(Math.min(1, (cutSec - from) / ramp), time(from))
      gain.linearRampToValueAtTime(0, time(cutSec))
    } else gain.setValueAtTime(0, when)
    if (!terminal) {
      frequency.setValueAtTime(0, time(endSec))
      gain.setValueAtTime(0, time(endSec))
      gain.linearRampToValueAtTime(1, time(endSec) + 0.003)
    }
  }
}

export function connectTimelineOutput(
  entry: TransportEntry,
  source: GainNode,
  destination: AudioNode,
  noiseInput: AudioNode = source,
  studio?: ReturnType<typeof createStudioFxNodes>
) {
  const ctx = source.context
  const curve = entry.sampleVolume?.length ? ctx.createGain() : undefined
  const filter = entry.filterOuts?.length ? ctx.createBiquadFilter() : undefined
  const gate = filter ? ctx.createGain() : undefined
  const rhythm =
    entry.pumpPoints?.length || entry.riserRanges?.length
      ? connectRhythmFx(entry, source, noiseInput)
      : undefined
  let output: AudioNode = rhythm?.output ?? source
  const eq = sampleEqBands.flatMap((band) => {
    const points = entry.sampleEq?.[band]
    if (!points?.length) return []
    const node = ctx.createBiquadFilter()
    node.type = { low: 'lowshelf', mid: 'peaking', high: 'highshelf' }[band] as BiquadFilterType
    node.frequency.value = { low: 220, mid: 1000, high: 3200 }[band]
    if (band === 'mid') node.Q.value = 0.9
    output.connect(node)
    output = node
    return [{ node, points }]
  })
  const lowpass = entry.sampleFilter?.length ? ctx.createBiquadFilter() : undefined
  if (lowpass) {
    lowpass.type = 'lowpass'
    lowpass.Q.value = -3
    output.connect(lowpass)
    output = lowpass
  }
  if (curve) {
    output.connect(curve)
    output = curve
  }
  if (filter && gate) {
    filter.type = 'highpass'
    filter.Q.value = -3
    output.connect(filter).connect(gate)
    output = gate
  }
  const echo = connectEchoOutput(entry, output, studio?.noise ?? destination)
  studio?.noise?.connect(destination)
  const studioEcho = connectStudioTransitionEcho(entry, studio?.noise ?? output, destination)
  const sampleEffects = connectSampleEffects(entry, output, destination)
  if (
    !curve &&
    !filter &&
    !echo &&
    !eq.length &&
    !lowpass &&
    !rhythm &&
    !sampleEffects &&
    !studio &&
    !studioEcho
  )
    return undefined
  return {
    schedule(when: number, offset: number) {
      rhythm?.schedule(when, offset)
      const local = entry.localStartSec + offset
      if (lowpass && entry.sampleFilter && offset < entry.duration) {
        const [first, ...rest] = visibleSampleVolume(
          entry.sampleFilter,
          local,
          entry.localStartSec + entry.duration
        )
        const hz = (db: number) => Math.min(ctx.sampleRate * 0.49, sampleFilterHz(db))
        lowpass.frequency.setValueAtTime(hz(first.db), when)
        for (const p of rest)
          lowpass.frequency.exponentialRampToValueAtTime(hz(p.db), when + p.sec - local)
      }
      for (const { node, points } of eq) {
        if (offset >= entry.duration) continue
        const [first, ...rest] = visibleSampleVolume(
          points,
          local,
          entry.localStartSec + entry.duration
        )
        node.gain.setValueAtTime(first.db, when)
        for (const p of rest) node.gain.linearRampToValueAtTime(p.db, when + p.sec - local)
      }
      if (curve && entry.sampleVolume && offset < entry.duration) {
        const [first, ...rest] = visibleSampleVolume(
          entry.sampleVolume,
          local,
          entry.localStartSec + entry.duration
        )
        curve.gain.setValueAtTime(10 ** (first.db / 20), when)
        for (const point of rest)
          curve.gain.exponentialRampToValueAtTime(10 ** (point.db / 20), when + point.sec - local)
      }
      if (filter && gate && entry.filterOuts)
        scheduleFilterOut(entry.filterOuts, filter, gate, when, local, entry.trackDuration)
      scheduleEchoGain(entry, echo, when, offset)
      sampleEffects?.schedule(when, offset)
      studio?.schedule(when, offset)
      studioEcho?.schedule(when, offset)
    },
    disconnect() {
      sampleEffects?.disconnect()
      studioEcho?.disconnect()
      studio?.disconnect()
      for (const { node } of eq) node.disconnect()
      lowpass?.disconnect()
      curve?.disconnect()
      filter?.disconnect()
      gate?.disconnect()
      echo?.disconnect()
      rhythm?.disconnect()
    }
  }
}
