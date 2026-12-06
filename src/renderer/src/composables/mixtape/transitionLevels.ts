type BeatInterval = { beat: number; start: number; end: number }
type Level = { beat: number; db: number }
export type LevelResult =
  { kind: 'clear' | 'insufficient' } | { kind: 'drop'; first: number; last: number }

export function transitionBeatIntervals(
  timeAt: (offset: number) => number,
  min: number,
  end: number
) {
  const intervals: BeatInterval[] = []
  for (let offset = -4; ; offset++) {
    const start = timeAt(offset)
    const next = timeAt(offset + 1)
    // Only compare complete beats. A short final transient can skew a partial beat.
    if (!(next > start) || next > end + 0.0001) break
    if (start >= min - 0.0001) intervals.push({ beat: offset + 1, start, end: next })
  }
  return intervals
}

export function measureBeatLevels(
  buffer: Pick<AudioBuffer, 'numberOfChannels' | 'getChannelData' | 'sampleRate' | 'length'>,
  origin: number,
  intervals: BeatInterval[]
): Level[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i)
  )
  return intervals.map(({ beat, start, end }) => {
    const from = Math.max(0, Math.round((start - origin) * buffer.sampleRate))
    const to = Math.min(buffer.length, Math.round((end - origin) * buffer.sampleRate))
    let sum = 0
    for (const samples of channels) {
      for (let i = from; i < to; i++) sum += samples[i] * samples[i]
    }
    const power = sum / Math.max(1, (to - from) * channels.length)
    return { beat, db: 10 * Math.log10(Math.max(1e-12, power)) }
  })
}

export function findTransitionLevelDrop(levels: Level[]): LevelResult {
  let comparable = 0
  let best: { first: number; last: number; depth: number } | undefined
  for (let i = 2; i < levels.length; i++) {
    const { beat, db } = levels[i]
    if (beat <= 0) continue
    const history = levels
      .slice(Math.max(0, i - 4), i)
      .map((level) => level.db)
      .sort((a, b) => a - b)
    const reference =
      (history[Math.floor(history.length / 2)] + history[Math.floor((history.length - 1) / 2)]) / 2
    if (reference <= -60) continue
    comparable++
    if (reference - db < 6) continue
    // Freeze the reference through a dip so its last quiet beats stay in the same run.
    let end = i
    let totalDepth = reference - db
    while (end + 1 < levels.length && reference - levels[end + 1].db >= 6) {
      end++
      totalDepth += reference - levels[end].db
    }
    if (end === i) continue
    const depth = totalDepth / (end - i + 1)
    if (!best || depth > best.depth) best = { first: beat, last: levels[end].beat, depth }
    i = end
  }
  if (best) return { kind: 'drop', first: best.first, last: best.last }
  return { kind: comparable >= 2 ? 'clear' : 'insufficient' }
}
