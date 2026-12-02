export const KICK_REGULARITY_WINDOW_BEATS = 16
export const MAX_KICK_REGULARITY_BONUS = 12

const unitInterval = (value: number) => Math.max(0, Math.min(1, value))

const periodicCorrelation = (centered: readonly number[], lag: number) => {
  let product = 0
  let firstPower = 0
  let secondPower = 0
  for (let index = lag; index < centered.length; index += 1) {
    const first = centered[index - lag]
    const second = centered[index]
    product += first * second
    firstPower += first ** 2
    secondPower += second ** 2
  }
  const normalization = Math.sqrt(firstPower * secondPower)
  return normalization > 0 ? unitInterval(product / normalization) : 0
}

export const scoreSongEnergyKickRegularity = (
  kickScores: readonly number[],
  onsetScores: readonly number[] = kickScores
) => {
  if (
    kickScores.length === 0 ||
    kickScores.length !== onsetScores.length ||
    kickScores.some((score) => !Number.isFinite(score)) ||
    onsetScores.some((score) => !Number.isFinite(score))
  ) {
    return null
  }
  const v13KickScore = kickScores.reduce((sum, score) => sum + score, 0) / kickScores.length
  const supportedBeats = onsetScores.filter((score) => score >= 25).length
  if (onsetScores.length !== KICK_REGULARITY_WINDOW_BEATS || supportedBeats < 4) {
    return {
      v13KickScore,
      supportedBeats,
      regularity: 0,
      bonus: 0,
      candidateKickScore: v13KickScore
    }
  }
  const meanOnset = onsetScores.reduce((sum, score) => sum + score, 0) / onsetScores.length
  const centered = onsetScores.map((score) => score - meanOnset)
  const modulation = Math.sqrt(
    centered.reduce((sum, score) => sum + score ** 2, 0) / onsetScores.length
  )
  const regularity = Math.max(periodicCorrelation(centered, 2), periodicCorrelation(centered, 4))
  const confidence = unitInterval((regularity - 0.55) / 0.45) * unitInterval(modulation / 15)
  const headroom = unitInterval((75 - v13KickScore) / 25)
  const bonus = MAX_KICK_REGULARITY_BONUS * confidence * unitInterval(meanOnset / 30) * headroom
  return {
    v13KickScore,
    supportedBeats,
    regularity,
    bonus,
    candidateKickScore: v13KickScore + bonus
  }
}
