import type { TransitionRange } from './transitionPresets'

// Keep at most the current and following phrases in memory for long practice loops.
const CHUNK_SECONDS = 8
export const STREAM_REGION_SECONDS = 4 * CHUNK_SECONDS

export function createStudioRegionStream(
  range: TransitionRange,
  context: AudioContext,
  output: AudioNode,
  render: (part: TransitionRange, stale: () => boolean) => Promise<AudioBuffer>,
  failed: (error: unknown) => void
) {
  const duration = range.end - range.start
  const count = Math.ceil(duration / CHUNK_SECONDS)
  // Equal chunks avoid a sub-frame final block when a region is just over a multiple of eight seconds.
  const span = duration / count
  const sources = new Set<AudioBufferSourceNode>()
  const buffers = new Map<number, Promise<AudioBuffer>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0
  let disposed = false
  const indexAt = (offset: number) => Math.min(count - 1, Math.floor((offset % duration) / span))
  function get(index: number) {
    let pending = buffers.get(index)
    if (!pending) {
      pending = render(
        { start: range.start + index * span, end: range.start + (index + 1) * span },
        () => disposed
      )
      buffers.set(index, pending)
    }
    return pending
  }
  function stop() {
    generation++
    clearTimeout(timer)
    for (const node of sources) node.stop()
    sources.clear()
  }
  function play(from: number) {
    stop()
    const token = generation
    // Start only when the first part is ready, using the monitor's audio clock for every later part.
    const origin = context.currentTime - from
    async function schedule(index: number, offset: number, at: number) {
      const stale = () => token !== generation || disposed
      try {
        const buffer = await get(index)
        if (stale()) return
        const end = at + span - offset
        const now = Math.max(context.currentTime, at)
        const within = offset + now - at
        if (now < end && within < buffer.duration) {
          const node = context.createBufferSource()
          node.buffer = buffer
          node.connect(output)
          sources.add(node)
          node.onended = () => {
            sources.delete(node)
            node.disconnect()
          }
          node.start(now, within, Math.min(end - now, buffer.duration - within))
        }
        const next = (index + 1) % count
        for (const key of buffers.keys()) if (key !== index && key !== next) buffers.delete(key)
        // Decode ahead, then enqueue the next voice a full half-chunk before this one ends.
        void get(next).catch((error) => {
          if (!stale()) failed(error)
        })
        timer = setTimeout(
          () => void schedule(next, 0, end),
          Math.max(0, (end - context.currentTime - span / 2) * 1000)
        )
      } catch (error) {
        if (!stale()) failed(error)
      }
    }
    const index = indexAt(from)
    void schedule(index, (from % duration) - index * span, origin + from)
    return origin
  }
  return {
    prepare: (from: number) => get(indexAt(from)),
    play,
    stop,
    duration,
    dispose() {
      disposed = true
      stop()
      buffers.clear()
    }
  }
}
