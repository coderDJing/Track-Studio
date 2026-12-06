import type { WindowStem } from '@shared/mixtapeLibraryMatch'
import type { TransportEntry } from './timelineTransportAudioData'
import type { RenderPart } from './mixtapeStreamRender'
type Span = { start: number; end: number }
export type ReadGain = (entry: TransportEntry, id: WindowStem, offset: number) => number
const otherStems: WindowStem[] = ['inst', 'bass', 'drums']
const tick = 1 / 120

// The automation graph samples these same instants, including its initial value
// before the first tick. Equal faders mix to the original signal exactly.
export function stemAutomationSpans(
  part: Pick<RenderPart, 'entry' | 'end'>,
  gain: ReadGain
): Span[] {
  const { entry } = part
  const length = Math.min(entry.duration, part.end - entry.startSec)
  if (entry.sampleClip) return [{ start: 0, end: length }]
  const spans: Span[] = []
  function inspect(offset: number) {
    const vocal = gain(entry, 'vocal', offset)
    if (otherStems.every((id) => gain(entry, id, offset) === vocal)) return
    // The graph's setTargetAtTime continues to sound after the last unequal tick.
    const start = Math.max(0, offset - tick)
    const end = Math.min(length, offset + 0.8)
    const previous = spans.at(-1)
    if (previous && previous.end >= start) previous.end = end
    else spans.push({ start, end })
  }
  inspect(0)
  const first = Math.ceil(entry.startSec / tick - 1e-8)
  for (let n = first; n * tick <= entry.startSec + length; n++) {
    inspect(Math.max(0, n * tick - entry.startSec))
  }
  return spans
}
