import { WINDOW_SAMPLE_RATE, type WindowStem } from '@shared/mixtapeLibraryMatch'
import type { TransportEntry } from './timelineTransportAudioData'

export async function readStemWindowBuffers(
  entry: TransportEntry,
  windows: { start: number; end: number }[],
  read: (start: number, end: number) => Promise<Record<WindowStem, Uint8Array>>,
  stale?: () => boolean,
  progress?: (done: number, total: number) => void
) {
  const refs: TransportEntry['stemAudioById'] = {}
  const looping = (entry.playbackSequence?.segments.length ?? 0) > 1
  // A one-shot can start hours into its source. Keep just its slice in memory.
  // Looped plans address absolute source frames while building their sequence.
  const windowOrigin = entry.sampleClip && !looping ? (windows[0]?.start ?? 0) : 0
  const baseFrame = Math.round(WINDOW_SAMPLE_RATE * windowOrigin)
  const end = looping ? entry.sourceDuration : (windows.at(-1)?.end ?? entry.sourceDuration)
  const lastFrame = Math.ceil(WINDOW_SAMPLE_RATE * end)
  const length = Math.max(1, lastFrame - baseFrame)
  for (const ref of Object.values(entry.stemAudioById ?? {})) {
    refs[ref.stemId] = {
      ...ref,
      audioBuffer: new AudioBuffer({ numberOfChannels: 2, length, sampleRate: WINDOW_SAMPLE_RATE })
    }
  }
  const total = windows.reduce((n, w) => n + Math.ceil((w.end - w.start) / 20), 0)
  let done = 0
  for (const span of windows) {
    // Bounded messages and a short crossfade between adjacent model outputs.
    // Each model call gets surrounding music beyond the section we retain.
    for (let left = span.start; left < span.end; left += 20) {
      if (stale?.()) throw Error('mixtape.outputCancelled')
      const coreEnd = Math.min(span.end, left + 20)
      const overlap = Math.min(left > span.start ? 0.1 : 0, left)
      const from = Math.max(0, left - overlap - 1)
      const to = Math.min(entry.sourceDuration, coreEnd + 1)
      progress?.(done, total)
      const data = await read(from, to)
      if (stale?.()) throw Error('mixtape.outputCancelled')
      done++
      const first = Math.round((left - overlap) * WINDOW_SAMPLE_RATE)
      const last = Math.min(lastFrame, Math.round(coreEnd * WINDOW_SAMPLE_RATE))
      const base = Math.round(from * WINDOW_SAMPLE_RATE)
      const fade = Math.round(overlap * WINDOW_SAMPLE_RATE)
      for (const ref of Object.values(refs)) {
        const bytes = data[ref.stemId]
        const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
        const available = Math.min(last, base + Math.floor(pcm.length / 2))
        if (!pcm.length || (available < last - 1 && coreEnd < entry.sourceDuration))
          throw Error('MIXTAPE_WINDOW_STEMS_INCOMPLETE')
        for (let ch = 0; ch < 2; ch++) {
          const out = ref.audioBuffer!.getChannelData(ch)
          for (let i = first; i < available; i++) {
            const input = pcm[2 * (i - base) + ch]
            const blend = fade ? Math.min(1, (i - first) / fade) : 1
            const frame = i - baseFrame
            out[frame] += (input - out[frame]) * blend
          }
        }
      }
    }
  }
  return { windowOrigin, stemAudioById: refs }
}
