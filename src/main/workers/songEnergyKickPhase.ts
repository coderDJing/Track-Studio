const BEATS_PER_BLOCK = 16
const MAX_SHIFT = 10
const AGREEMENT_RADIUS = 2
const MIN_SUPPORT = BEATS_PER_BLOCK / 2

export const estimateKickPhaseOffsets = (
  beatFrames: readonly number[],
  widePower: Float64Array
): Int8Array => {
  const result = new Int8Array(beatFrames.length)
  const frameCount = widePower.length - 1
  const typicalPower = widePower[frameCount] / frameCount
  if (!(typicalPower > 0)) return result
  const meanPower = (start: number, end: number) =>
    (widePower[end] - widePower[start]) / (end - start)

  for (let block = 0; block < beatFrames.length; block += BEATS_PER_BLOCK) {
    const end = Math.min(beatFrames.length, block + BEATS_PER_BLOCK)
    const offsets: number[] = []
    for (let index = block; index < end; index += 1) {
      const beat = beatFrames[index]
      if (!Number.isFinite(beat) || beat - MAX_SHIFT < 3 || beat + MAX_SHIFT + 2 > frameCount) {
        continue
      }
      let strongestRise = 0
      let strongestOffset = 0
      for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT; shift += 1) {
        const frame = beat + shift
        const before = meanPower(frame - 3, frame)
        const after = meanPower(frame, frame + 2)
        const rise = after - before
        if (after < 0.1 * typicalPower || after < 2 * before || rise <= strongestRise) continue
        strongestRise = rise
        strongestOffset = shift
      }
      if (strongestRise > 0) offsets.push(strongestOffset)
    }

    let consensus: number[] = []
    for (let center = -MAX_SHIFT; center <= MAX_SHIFT; center += 1) {
      const agreeing = offsets.filter((offset) => Math.abs(offset - center) <= AGREEMENT_RADIUS)
      if (agreeing.length > consensus.length) consensus = agreeing
    }
    if (consensus.length < MIN_SUPPORT) continue
    consensus.sort((left, right) => left - right)
    const middle = Math.floor(consensus.length / 2)
    const median = Math.round(
      (consensus[Math.floor((consensus.length - 1) / 2)] + consensus[middle]) / 2
    )
    result.fill(median, block, end)
  }
  return result
}
