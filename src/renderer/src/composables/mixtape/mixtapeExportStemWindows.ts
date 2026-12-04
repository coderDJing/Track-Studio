import { stemAutomationSpans, type ReadGain } from './timelineStemAutomationSpans'
export { stemAutomationSpans } from './timelineStemAutomationSpans'
import { readStemWindowBuffers } from './mixtapeStemWindowBuffers'
import type { MixtapeStemProfile } from '@shared/mixtapeStemProfiles'
import { streamCommand, type RenderPart, type StreamOptions } from './mixtapeStreamRender'
import { resolveEntryPlaybackOffsetPlanSec } from './timelineTransportPositionMapping'
import { resolveTransportEntryTimeMap } from './timelineTransportPlaybackRate'
import { sourceWindow } from './timelineStemWindows'

type Span = { start: number; end: number }
// Integrate the scheduled playback-rate targets, including their exponential
// approach. These are the same sync targets given to the offline sources.
function playbackDistance(part: RenderPart) {
  let time = part.start
  let rate = part.entry.tempoRatio
  let target = rate
  let tau = 0.04
  let distance = 0
  let index = 0
  function advance(next: number) {
    const duration = Math.max(0, next - time)
    const decay = Math.exp(-duration / tau)
    distance += target * duration + (rate - target) * tau * (1 - decay)
    rate = target + (rate - target) * decay
    time = next
  }
  return (next: number) => {
    while (index < part.targets.length && part.targets[index].time <= next) {
      const event = part.targets[index++]
      advance(Math.max(time, event.time))
      target = event.value
      tau = event.timeConstant
    }
    advance(next)
    return distance
  }
}

export function exportSourceWindows(part: RenderPart, spans: Span[]): Span[] {
  const { entry } = part
  if (!spans.length) return []
  if (entry.exitRender) {
    const feed = entry.exitRender.beat * (entry.exitRender.kind === 'roll' ? 2 : 1)
    return [
      sourceWindow(
        resolveTransportEntryTimeMap(entry),
        entry.localStartSec,
        entry.localStartSec + feed,
        entry.sourceDuration
      )
    ]
  }
  const distance = playbackDistance(part)
  const loop = entry.playbackSequence && entry.playbackSequence.segments.length > 1
  const offset =
    (loop ? resolveEntryPlaybackOffsetPlanSec(entry, 0) : entry.sourceOffsetSec) -
    distance(entry.startSec)
  const windows: Span[] = []
  function include(left: number, right: number) {
    const start = Math.max(0, Math.floor(left - 1))
    const end = Math.min(entry.sourceDuration, Math.ceil(right + 1))
    if (end > start) windows.push({ start, end })
  }
  for (const span of spans) {
    const start = offset + distance(entry.startSec + span.start)
    const end = offset + distance(entry.startSec + span.end)
    if (loop) {
      for (const segment of entry.playbackSequence!.segments) {
        const a = Math.max(start, segment.planStartSec)
        const b = Math.min(end, segment.planEndSec)
        if (a < b)
          include(
            segment.sourceStartSec + a - segment.planStartSec,
            segment.sourceStartSec + b - segment.planStartSec
          )
      }
    } else include(start, end)
  }
  windows.sort((a, b) => a.start - b.start)
  const merged: Span[] = []
  for (const window of windows) {
    const previous = merged.at(-1)
    if (previous && previous.end >= window.start) previous.end = Math.max(previous.end, window.end)
    else merged.push(window)
  }
  return merged
}

export async function prepareExportVoice(
  part: RenderPart,
  options: StreamOptions,
  profile: MixtapeStemProfile,
  gain: ReadGain
): Promise<RenderPart> {
  const entry = part.entry
  // Full-mix sample clips and imported audio already point at their original PCM.
  if (entry.sampleClip && !entry.windowSource) return part
  const spans = stemAutomationSpans(part, gain)
  if (!spans.length)
    return { ...part, entry: { ...entry, originalOnly: true, stemAudioById: undefined } }
  if (!entry.windowSource) return part // Files for this exact export model are already available.
  const windows = exportSourceWindows(part, spans)
  const buffers = await readStemWindowBuffers(
    entry,
    windows,
    (start, end) =>
      streamCommand(options.id, 'stem-window', {
        window: { filePath: entry.windowSource, profile, start, end }
      }),
    options.shouldAbort,
    (done, total) =>
      options.onProgress({ stageKey: 'mixtape.outputProgressStemWindows', done, total, percent: 0 })
  )
  return { ...part, entry: { ...entry, ...buffers } }
}
