// All spans use project seconds. Waveform peaks cover exactly the given analysis window.
type Span = { start: number; end: number }
type Profile = Span & { peaks: number[] }

function strength(profile: Profile, span: Span) {
  const scale = profile.peaks.length / (profile.end - profile.start)
  const from = Math.max(0, Math.floor((span.start - profile.start) * scale))
  const to = Math.min(profile.peaks.length, Math.ceil((span.end - profile.start) * scale))
  let sum = 0
  for (let i = from; i < to; i++) sum += profile.peaks[i]
  return sum / Math.max(1, to - from)
}

export function rankVocalPlacements(
  sourceBars: Span[],
  targetBars: Span[],
  vocals: Profile,
  incomingVocals: Profile,
  backing: Profile
) {
  const sources = sourceBars
    .map((span) => ({ span, level: strength(vocals, span) }))
    .filter((item) => item.level > 0.003)
    .sort((a, b) => b.level - a.level)
  for (const { span: source } of sources) {
    const duration = source.end - source.start
    const candidates = targetBars
      .filter(
        (target) =>
          (target.start >= source.end - 0.0001 ||
            target.start + duration <= source.start + 0.0001) &&
          target.start >= 0 &&
          target.start + duration <= backing.end + 0.0001 &&
          Math.abs((target.end - target.start) / duration - 1) < 0.06
      )
      .map((target) => {
        const span = { start: target.start, end: target.start + duration }
        const music = strength(backing, span)
        return {
          start: target.start,
          music,
          score: music / (0.015 + strength(incomingVocals, span))
        }
      })
      .filter((c) => c.music > 0.003)
      .sort((a, b) => b.score - a.score || a.start - b.start)
    if (candidates.length) return candidates.slice(0, 3).map(({ start }) => ({ source, start }))
  }
  return []
}

/** A rest on either side distinguishes a whole sung phrase from a clipped window. */
export function vocalPhrases(profile: Profile, beat: number): Span[] {
  const { peaks, start, end } = profile
  const step = (end - start) / peaks.length
  if (!(step > 0 && beat > 0)) return []
  const threshold = Math.max(0.004, Math.max(...peaks) * 0.055)
  const rest = Math.max(2, Math.ceil((beat * 0.85) / step))
  const phrases: Span[] = []
  let onset = -1,
    last = -1
  for (let i = 0; i < peaks.length; i++) {
    if (peaks[i] > threshold) {
      if (onset < 0) onset = i
      last = i
    } else if (onset >= 0 && i - last >= rest) {
      if (onset > 0 && (last - onset + 1) * step >= beat * 2)
        phrases.push({
          start: Math.max(start, start + onset * step - 0.06),
          end: start + (last + 1) * step + Math.min(0.12, step)
        })
      onset = -1
    }
  }
  return phrases
}
