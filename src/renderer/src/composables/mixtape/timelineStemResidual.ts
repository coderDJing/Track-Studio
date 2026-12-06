import type { TransportEntry, TransportStemId } from './timelineTransportAudioData'

export type StemBusId = TransportStemId | 'original'
export function stemSources(entry: TransportEntry, ids: TransportStemId[]) {
  const sources: { stemId: StemBusId; audioBuffer: AudioBuffer }[] = []
  if (entry.originalOnly && entry.audioRef?.audioBuffer) {
    sources.push({ stemId: 'original', audioBuffer: entry.audioRef.audioBuffer })
    return sources
  }
  for (const stemId of ids) {
    const audioBuffer = entry.stemAudioById?.[stemId]?.audioBuffer
    if (audioBuffer) sources.push({ stemId, audioBuffer })
  }
  if (!entry.sampleClip && sources.length === 4 && entry.audioRef?.audioBuffer) {
    sources.unshift({ stemId: 'original', audioBuffer: entry.audioRef.audioBuffer })
  }
  return sources
}
// Original × common + Σ stem × (fader − common). At unity only the original
// plays. A fully closed fader drops the common signal, keeping isolated stems clean.
export function stemBusLevels(ids: StemBusId[], read: (id: TransportStemId) => number) {
  if (ids.length === 1 && ids[0] === 'original') return [read('vocal')]
  const gains = ids.map((id) => (id === 'original' ? Infinity : read(id)))
  if (!ids.includes('original')) return gains
  const common = Math.min(...gains)
  return gains.map((g, i) => (ids[i] === 'original' ? common : g - common))
}
