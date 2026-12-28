export const CURRENT_SONG_ENERGY_ALGORITHM_VERSION = 19
export const CURRENT_SONG_GROOVE_ALGORITHM_VERSION = 4

export const SONG_ENERGY_MODELS = {
  5: 'musicnn-deam-emomusic',
  6: 'musicnn-deam-emomusic-acoustic-v6',
  7: 'musicnn-deam-emomusic-beatphrase-v7',
  8: 'musicnn-deam-emomusic-segment-v8',
  9: 'musicnn-deam-emomusic-structure-v9',
  10: 'musicnn-deam-emomusic-structure-v10',
  11: 'musicnn-deam-emomusic-structure-v11',
  12: 'musicnn-deam-emomusic-structure-v12',
  13: 'musicnn-deam-emomusic-structure-v13',
  14: 'musicnn-deam-emomusic-structure-v14',
  15: 'musicnn-deam-emomusic-structure-v15',
  16: 'musicnn-deam-emomusic-structure-v16',
  17: 'psychoacoustic-beatgrid-v17',
  18: 'psychoacoustic-beatgrid-v18',
  19: 'psychoacoustic-beatgrid-v19'
} as const

export const CURRENT_SONG_ENERGY_MODEL = SONG_ENERGY_MODELS[CURRENT_SONG_ENERGY_ALGORITHM_VERSION]

const RETIRED_SONG_ENERGY_ALGORITHM_VERSIONS: ReadonlySet<number> = new Set([17])

export const isRetiredSongEnergyVersion = (version: unknown): boolean => {
  const numeric = Number(version)
  return Number.isFinite(numeric) && RETIRED_SONG_ENERGY_ALGORITHM_VERSIONS.has(Math.floor(numeric))
}

export const SONG_ENERGY_AROUSAL_MIN = 1
export const SONG_ENERGY_AROUSAL_MAX = 9

export type SongEnergyScorePayload = {
  energyScore: number
  energyAlgorithmVersion: number
}

export type SongEnergyAnalysisV5 = {
  version: keyof typeof SONG_ENERGY_MODELS
  model: (typeof SONG_ENERGY_MODELS)[keyof typeof SONG_ENERGY_MODELS]
  sustainedScore: number
  averageScore: number
  medianScore: number
  peakScore: number
  rangeScore: number
  confidence: number
  patchCount: number
  danceabilityScore?: number
  dancefloorScore?: number
  dropScore?: number
  breakdownScore?: number
  rhythmicScore?: number
  grooveScore?: number
  grooveAlgorithmVersion?: number
  mainSectionScore?: number
  highEnergyCoverageScore?: number
  dropCount?: number
  breakdownCount?: number
  drivingScore?: number
  energyCurve?: SongEnergyCurvePoint[]
}

export type SongEnergyAnalysis = SongEnergyAnalysisV5

export type SongEnergyCurveRole =
  'intro' | 'build' | 'drop' | 'high' | 'breakdown' | 'steady' | 'outro'

export type SongEnergyCurvePoint = {
  timeMs: number
  score: number
  role: SongEnergyCurveRole
}

export const SONG_ENERGY_ANALYSIS_SCORE_KEYS = [
  'dancefloorScore',
  'danceabilityScore',
  'rhythmicScore',
  'grooveScore',
  'drivingScore',
  'mainSectionScore',
  'highEnergyCoverageScore',
  'dropScore',
  'breakdownScore',
  'peakScore',
  'rangeScore',
  'confidence'
] as const

export type SongEnergyAnalysisScoreKey = (typeof SONG_ENERGY_ANALYSIS_SCORE_KEYS)[number]

const songEnergyAnalysisScoreKeySet = new Set<string>(SONG_ENERGY_ANALYSIS_SCORE_KEYS)

export const isSongEnergyAnalysisScoreKey = (value: string): value is SongEnergyAnalysisScoreKey =>
  songEnergyAnalysisScoreKeySet.has(value)

export const getSongEnergyAnalysisScore = (
  analysis: SongEnergyAnalysisV5 | null | undefined,
  key: string
): number | undefined => {
  if (
    !analysis ||
    isRetiredSongEnergyVersion(analysis.version) ||
    !isSongEnergyAnalysisScoreKey(key)
  ) {
    return undefined
  }
  const value = analysis[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export const normalizeSongEnergyAnalysis = (value: unknown): SongEnergyAnalysisV5 | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const candidate = value as Partial<SongEnergyAnalysisV5>
  const { version, model } = candidate
  if (typeof version !== 'number' || model === undefined || SONG_ENERGY_MODELS[version] !== model) {
    return undefined
  }
  const scores = [
    candidate.sustainedScore,
    candidate.averageScore,
    candidate.medianScore,
    candidate.peakScore,
    candidate.rangeScore,
    candidate.confidence
  ]
  if (
    scores.some(
      (score) => typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100
    ) ||
    typeof candidate.patchCount !== 'number' ||
    !Number.isInteger(candidate.patchCount) ||
    candidate.patchCount <= 0
  ) {
    return undefined
  }
  const optionalScores = [
    candidate.danceabilityScore,
    candidate.dancefloorScore,
    candidate.dropScore,
    candidate.breakdownScore,
    candidate.rhythmicScore,
    candidate.grooveScore,
    candidate.mainSectionScore,
    candidate.highEnergyCoverageScore,
    candidate.drivingScore
  ]
  if (
    optionalScores.some(
      (score) =>
        score !== undefined &&
        (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100)
    )
  ) {
    return undefined
  }
  const optionalCounts = [candidate.dropCount, candidate.breakdownCount]
  const grooveVersion = candidate.grooveAlgorithmVersion
  if (grooveVersion !== undefined && (!Number.isSafeInteger(grooveVersion) || grooveVersion <= 0)) {
    return undefined
  }
  if (
    optionalCounts.some(
      (count) =>
        count !== undefined &&
        (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 100)
    )
  ) {
    return undefined
  }
  const allowedCurveRoles = new Set<SongEnergyCurveRole>([
    'intro',
    'build',
    'drop',
    'high',
    'breakdown',
    'steady',
    'outro'
  ])
  const energyCurve = Array.isArray(candidate.energyCurve)
    ? candidate.energyCurve
        .map((point): SongEnergyCurvePoint | null => {
          if (!point || typeof point !== 'object' || Array.isArray(point)) return null
          const curvePoint = point as Partial<SongEnergyCurvePoint>
          if (
            typeof curvePoint.timeMs !== 'number' ||
            !Number.isFinite(curvePoint.timeMs) ||
            curvePoint.timeMs < 0 ||
            typeof curvePoint.score !== 'number' ||
            !Number.isFinite(curvePoint.score) ||
            curvePoint.score < 0 ||
            curvePoint.score > 100 ||
            typeof curvePoint.role !== 'string' ||
            !allowedCurveRoles.has(curvePoint.role as SongEnergyCurveRole)
          ) {
            return null
          }
          return {
            timeMs: Math.round(curvePoint.timeMs),
            score: Math.round(curvePoint.score),
            role: curvePoint.role as SongEnergyCurveRole
          }
        })
        .filter((point): point is SongEnergyCurvePoint => point !== null)
    : undefined
  if (candidate.energyCurve !== undefined && (!energyCurve || energyCurve.length === 0)) {
    return undefined
  }
  return {
    version,
    model,
    sustainedScore: Math.round(Number(candidate.sustainedScore)),
    averageScore: Math.round(Number(candidate.averageScore)),
    medianScore: Math.round(Number(candidate.medianScore)),
    peakScore: Math.round(Number(candidate.peakScore)),
    rangeScore: Math.round(Number(candidate.rangeScore)),
    confidence: Math.round(Number(candidate.confidence)),
    patchCount: Number(candidate.patchCount),
    ...(candidate.danceabilityScore === undefined
      ? {}
      : { danceabilityScore: Math.round(candidate.danceabilityScore) }),
    ...(candidate.dancefloorScore === undefined
      ? {}
      : { dancefloorScore: Math.round(candidate.dancefloorScore) }),
    ...(candidate.dropScore === undefined ? {} : { dropScore: Math.round(candidate.dropScore) }),
    ...(candidate.breakdownScore === undefined
      ? {}
      : { breakdownScore: Math.round(candidate.breakdownScore) }),
    ...(candidate.rhythmicScore === undefined
      ? {}
      : { rhythmicScore: Math.round(candidate.rhythmicScore) }),
    ...(candidate.grooveScore === undefined
      ? {}
      : { grooveScore: Math.round(candidate.grooveScore) }),
    ...(grooveVersion === undefined ? {} : { grooveAlgorithmVersion: grooveVersion }),
    ...(candidate.mainSectionScore === undefined
      ? {}
      : { mainSectionScore: Math.round(candidate.mainSectionScore) }),
    ...(candidate.highEnergyCoverageScore === undefined
      ? {}
      : { highEnergyCoverageScore: Math.round(candidate.highEnergyCoverageScore) }),
    ...(candidate.dropCount === undefined ? {} : { dropCount: candidate.dropCount }),
    ...(candidate.breakdownCount === undefined ? {} : { breakdownCount: candidate.breakdownCount }),
    ...(candidate.drivingScore === undefined
      ? {}
      : { drivingScore: Math.round(candidate.drivingScore) }),
    ...(energyCurve === undefined ? {} : { energyCurve })
  }
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export const normalizeSongEnergyScore = (value: unknown): number | undefined => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return undefined
  return clamp(Math.round(numeric), 0, 100)
}

export const buildSongEnergyScoreFromArousal = (
  arousal: unknown
): SongEnergyScorePayload | null => {
  const numeric = Number(arousal)
  if (!Number.isFinite(numeric)) return null
  const normalized =
    (clamp(numeric, SONG_ENERGY_AROUSAL_MIN, SONG_ENERGY_AROUSAL_MAX) - SONG_ENERGY_AROUSAL_MIN) /
    (SONG_ENERGY_AROUSAL_MAX - SONG_ENERGY_AROUSAL_MIN)
  return {
    energyScore: normalizeSongEnergyScore(normalized * 100) ?? 0,
    energyAlgorithmVersion: CURRENT_SONG_ENERGY_ALGORITHM_VERSION
  }
}

export const hasCurrentSongEnergyAnalysis = (
  info: { energyScore?: unknown; energyAlgorithmVersion?: unknown } | null | undefined
) =>
  normalizeSongEnergyScore(info?.energyScore) !== undefined &&
  Number(info?.energyAlgorithmVersion) === CURRENT_SONG_ENERGY_ALGORITHM_VERSION

export const hasUsableSongEnergyAnalysis = (
  info:
    | {
        energyScore?: unknown
        energyAlgorithmVersion?: unknown
        energyAnalysis?: unknown
      }
    | null
    | undefined
) => {
  const analysisVersion =
    info?.energyAnalysis && typeof info.energyAnalysis === 'object'
      ? (info.energyAnalysis as { version?: unknown }).version
      : undefined
  return (
    normalizeSongEnergyScore(info?.energyScore) !== undefined &&
    !isRetiredSongEnergyVersion(info?.energyAlgorithmVersion) &&
    !isRetiredSongEnergyVersion(analysisVersion)
  )
}
