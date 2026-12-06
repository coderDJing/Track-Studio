import { stemBusLevels } from './timelineStemResidual'
import type { TrackGraphNode } from './timelineTransportPlaybackNodes'
import type { TransportEntry, TransportStemId } from './timelineTransportAudioData'

export function applyGraphEnvelopes(
  nodes: TrackGraphNode[],
  timelineSec: number,
  now: number,
  resolveEntryEnvelopeValue: (
    entry: TransportEntry,
    id: TransportStemId | 'volume' | 'gain',
    time: number
  ) => number,
  resolveEntryEqDbValue: (
    entry: TransportEntry,
    band: 'low' | 'mid' | 'high',
    time: number
  ) => number
) {
  for (const node of nodes) {
    const entry = node.entry
    const localTimelineSec = timelineSec - entry.startSec
    if (localTimelineSec < 0 || localTimelineSec > entry.duration) continue
    const nextVolume = resolveEntryEnvelopeValue(entry, 'volume', localTimelineSec)
    const nextGain = resolveEntryEnvelopeValue(entry, 'gain', localTimelineSec)
    if (node.stemNodes.length) {
      const levels = stemBusLevels(
        node.stemNodes.map((s) => s.stemId),
        (id) => resolveEntryEnvelopeValue(entry, id, localTimelineSec)
      )
      for (const [i, stemNode] of node.stemNodes.entries()) {
        const nextStemGain = levels[i]
        try {
          stemNode.stemGain.gain.setTargetAtTime(nextStemGain, now, 0.04)
        } catch {}
      }
    }
    if (node.eqHigh) {
      const nextEqHighDb = resolveEntryEqDbValue(entry, 'high', localTimelineSec)
      const nextEqMidDb = resolveEntryEqDbValue(entry, 'mid', localTimelineSec)
      const nextEqLowDb = resolveEntryEqDbValue(entry, 'low', localTimelineSec)
      try {
        node.eqHigh?.gain.setTargetAtTime(nextEqHighDb, now, 0.04)
      } catch {}
      try {
        node.eqMid?.gain.setTargetAtTime(nextEqMidDb, now, 0.04)
      } catch {}
      try {
        node.eqLow?.gain.setTargetAtTime(nextEqLowDb, now, 0.04)
      } catch {}
    }
    try {
      if (!entry.sampleClip) node.volume.gain.setTargetAtTime(nextVolume, now, 0.04)
    } catch {}
    try {
      node.gain.gain.setTargetAtTime(nextGain, now, 0.04)
    } catch {}
  }
}
