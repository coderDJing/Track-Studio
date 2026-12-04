import { rankPhrasePitch, type BarChroma } from '../../shared/mixtapePhraseHarmony'
import {
  vocalFrameSec,
  type LibraryMatchRequest,
  type MatchPlacement
} from '../../shared/mixtapeLibraryMatch'
import {
  bandWindows,
  bandStride,
  compareBarBands,
  bandPenalty
} from '../../shared/mixtapePhraseBands'
export type Bar = {
  bands?: Float32Array
  start: number
  end: number
  vocal: BarChroma
  backing: BarChroma
}
export type LibraryPhraseIndex = { bars: Bar[]; levels: Float32Array; seconds: number }
export function indexPlacementFit(
  index: LibraryPhraseIndex,
  phrase: NonNullable<LibraryMatchRequest['phrase']>,
  point: MatchPlacement,
  duration: number,
  vocal: boolean,
  pitch: number
) {
  const speed = point.speed ?? 1,
    end = point.start + duration * speed
  let lo = 0,
    hi = index.bars.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (index.bars[mid].end <= point.start + 1e-6) lo = mid + 1
    else hi = mid
  }
  const rows: BarChroma[] = []
  const penalties: number[] = []
  let sung = 0
  for (let i = 0; i < phrase.starts.length; i++) {
    const a = point.start + phrase.starts[i] * speed,
      b = point.start + (phrase.starts[i + 1] ?? duration) * speed
    const bins = new Float64Array(12)
    let weight = 0
    while (lo < index.bars.length && index.bars[lo].end <= a + 1e-6) lo++
    for (let j = lo; j < index.bars.length && index.bars[j].start < b; j++) {
      const bar = index.bars[j],
        notes = vocal ? bar.vocal : bar.backing
      if (!notes) continue
      const overlap = Math.max(0, Math.min(bar.end, b) - Math.max(bar.start, a))
      for (let k = 0; k < 12; k++) bins[k] += overlap * notes[k]
      weight += overlap
    }
    const local = phrase.bands?.[i]
    if (local && index.bars[lo]?.bands) {
      const aligned = new Float32Array(local.length)
      let j = lo
      for (let w = 0; w < bandWindows; w++) {
        const time = a + ((b - a) * (w + 0.5)) / bandWindows
        while (j < index.bars.length && index.bars[j].end <= time) j++
        const bar = index.bars[j]
        if (!bar?.bands || bar.start > time) continue
        const k =
          Math.min(
            bandWindows - 1,
            Math.floor(((time - bar.start) / (bar.end - bar.start)) * bandWindows)
          ) * bandStride
        aligned.set(bar.bands.subarray(k, k + bandStride), w * bandStride)
      }
      penalties[i] = bandPenalty(
        vocal ? compareBarBands(aligned, local) : compareBarBands(local, aligned)
      )
    }
    rows.push(weight > 0 ? bins.map((x) => x / weight) : null)
  }
  // Separation bleed can have a clear pitch of its own. Check the measured
  // voice-versus-accompaniment activity before recommending a candidate singer.
  if (vocal) {
    const from = Math.max(0, Math.ceil(point.start / vocalFrameSec - 0.5)),
      to = Math.min(index.levels.length, Math.ceil(end / vocalFrameSec - 0.5))
    for (let j = from; j < to; j++) if (index.levels[j] >= 0.005) sung++
    if (!sung || sung < 0.12 * (to - from)) return 0
  }
  const result = rankPhrasePitch(phrase.chroma, rows, vocal, pitch, penalties)
  return result.measured ? result.score * (point.placementFit ?? 1) : 0
}
