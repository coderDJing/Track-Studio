import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { sampleClipLength } from './timelineSampleClips'
import type { TransportEntry } from './timelineTransportAudioData'
import { resolveTransportEntryTimeMap } from './timelineTransportPlaybackRate'
import type { VocalAnalysis } from '@shared/mixtapeVocalTimbre'

export async function analyzeVocalSample(
  clip: MixtapeSampleClip,
  entry: TransportEntry,
  bins: number,
  read: VocalAnalysis,
  stale?: () => boolean
) {
  const vocal = entry.stemAudioById?.vocal?.audioBuffer,
    inst = entry.stemAudioById?.inst?.audioBuffer,
    drums = entry.stemAudioById?.drums?.audioBuffer
  if (!vocal || !inst || !drums) throw Error('Missing vocal analysis buffers')
  const buffers = { vocal, inst, drums }
  const { mapLocalToSource } = resolveTransportEntryTimeMap(entry)
  const step = sampleClipLength(clip, entry.trackDuration) / bins
  const samples = Math.max(1, Math.ceil(step / 0.04))
  const times = new Array<number>(samples)
  const peaks: number[] = []
  let slice = performance.now()
  for (let i = 0; i < bins; i++) {
    if (performance.now() - slice > 12) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      slice = performance.now()
    }
    if (stale?.()) return []
    for (let j = 0; j < samples; j++) {
      const local = clip.sourceStartSec + (i + (j + 0.5) / samples) * step
      times[j] = mapLocalToSource(local) - (entry.windowOrigin ?? 0)
    }
    peaks.push(read(buffers, times))
  }
  return peaks
}
