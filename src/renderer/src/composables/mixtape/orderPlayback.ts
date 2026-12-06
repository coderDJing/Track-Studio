import type { TransportEntry } from './timelineTransportAudioData'

type SongSpan = { id: string; start: number; end: number }
type PlaybackCue = { at: number; id: string | null }

type ScheduledEntry = Pick<
  TransportEntry,
  'trackId' | 'startSec' | 'duration' | 'localStartSec' | 'echoTap' | 'sampleClip'
>

// Loop sections share one row. Keep the original start even when seeking past earlier sections.
export function scheduledSongSpans(nodes: readonly { entry: ScheduledEntry }[]) {
  const spans = new Map<string, SongSpan>()
  for (const { entry } of nodes) {
    if (entry.sampleClip || entry.echoTap) continue
    const start = entry.startSec - entry.localStartSec
    const end = entry.startSec + entry.duration
    const previous = spans.get(entry.trackId)
    if (previous) {
      previous.start = Math.min(previous.start, start)
      previous.end = Math.max(previous.end, end)
    } else spans.set(entry.trackId, { id: entry.trackId, start, end })
  }
  return spans
}

// Spans are in the current timeline's chronological order, with mix order breaking ties.
export function buildOrderPlaybackCues(songs: readonly SongSpan[]): PlaybackCue[] {
  const edges: { at: number; index: number; entering: boolean }[] = []
  const overlapping: SongSpan[] = []
  for (const [index, song] of songs.entries()) {
    if (!Number.isFinite(song.start) || !Number.isFinite(song.end) || song.end <= song.start)
      continue
    while (overlapping.length && overlapping[overlapping.length - 1].end <= song.start)
      overlapping.pop()
    const previous = overlapping.at(-1)
    const handoff = previous ? (song.start + Math.min(previous.end, song.end)) / 2 : song.start
    edges.push({ at: handoff, index, entering: true }, { at: song.end, index, entering: false })
    overlapping.push(song)
  }
  edges.sort((a, b) => a.at - b.at)
  const active = new Set<number>()
  const cues: PlaybackCue[] = []
  for (let i = 0; i < edges.length;) {
    const at = edges[i].at
    do {
      const edge = edges[i++]
      if (edge.entering) active.add(edge.index)
      else active.delete(edge.index)
    } while (i < edges.length && edges[i].at === at)
    // A short clip can end while a longer one underneath is still playing.
    let latest = -1
    for (const index of active) latest = Math.max(latest, index)
    const id = latest < 0 ? null : songs[latest].id
    if (id !== cues.at(-1)?.id) cues.push({ at, id })
  }
  return cues
}

export function orderTrackAt(cues: readonly PlaybackCue[], sec: number): string | null {
  let low = 0,
    high = cues.length
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2)
    if (cues[mid].at <= sec) low = mid + 1
    else high = mid
  }
  return low ? cues[low - 1].id : null
}
