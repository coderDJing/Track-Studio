import { normalizeCamelotKey } from './keyDisplay'
import { harmonyDistance, harmonyMove, type HarmonyMode } from './mixtapeHarmony'
import {
  hasUsableSongEnergyAnalysis,
  normalizeSongEnergyScore,
  type SongEnergyAnalysisV5
} from './songEnergy'
import type { SetAutoOrderSong } from './setAutoOrder'

export const getSetAutoOrderEnergy = (song: SetAutoOrderSong) => {
  if (song.fileMissing || song.neteasePendingDownload || !hasUsableSongEnergyAnalysis(song)) return
  if (
    song.energySourceGridSignature &&
    song.energySourceGridSignature !== song.beatGridMap?.signature
  )
    return
  if (song.dynamicBpms && !song.energySourceGridSignature) return
  return normalizeSongEnergyScore(song.energyScore)
}

const normalizeTag = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_–—-]+/gu, ' ')
    .trim()

const validTempo = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

const INTRO_OUTRO_WINDOW_SEC = 28

const minStableSpanSec = (bpm: number) => Math.min(8, Math.max(3, (16 * 60) / bpm))

/**
 * 从 beatGridMap 提取进歌稳定段速度（entryBpm）与出歌稳定段速度（exitBpm）。
 * 固定网格两者相等；多段动态网格跳过首尾极短的拾音/尾拍抖动段，锁定真实混音进出段速度。
 */
export function resolveOrderTrackTempos(song: SetAutoOrderSong): {
  entryBpm?: number
  exitBpm?: number
  dynamic: boolean
  exactEndpoints: boolean
} {
  const rawClips = song.beatGridMap?.clips
  if (Array.isArray(rawClips) && rawClips.length > 0) {
    const clips = rawClips
      .filter(
        (clip) =>
          clip &&
          typeof clip.startSec === 'number' &&
          Number.isFinite(clip.startSec) &&
          clip.startSec >= 0 &&
          validTempo(clip.bpm)
      )
      .slice()
      .sort((a, b) => a.startSec - b.startSec)

    if (clips.length === 1) {
      return {
        entryBpm: clips[0].bpm,
        exitBpm: clips[0].bpm,
        dynamic: false,
        exactEndpoints: true
      }
    }
    if (clips.length > 1) {
      const durationSec =
        typeof song.durationSec === 'number' &&
        Number.isFinite(song.durationSec) &&
        song.durationSec > clips[clips.length - 1].startSec
          ? song.durationSec
          : undefined

      const clipSpan = (index: number) => {
        if (index + 1 < clips.length) return clips[index + 1].startSec - clips[index].startSec
        return durationSec !== undefined ? durationSec - clips[index].startSec : Infinity
      }

      let entryBpm = clips[0].bpm
      if (clipSpan(0) < minStableSpanSec(clips[0].bpm)) {
        let bestEntrySpan = clipSpan(0)
        for (let i = 0; i < clips.length; i += 1) {
          if (i > 0 && clips[i].startSec > INTRO_OUTRO_WINDOW_SEC) break
          const span = clipSpan(i)
          if (span >= minStableSpanSec(clips[i].bpm)) {
            entryBpm = clips[i].bpm
            break
          }
          if (span > bestEntrySpan) {
            bestEntrySpan = span
            entryBpm = clips[i].bpm
          }
        }
      }

      const lastIdx = clips.length - 1
      let exitBpm = clips[lastIdx].bpm
      if (durationSec !== undefined && clipSpan(lastIdx) < minStableSpanSec(clips[lastIdx].bpm)) {
        const outroFloor = Math.max(0, durationSec - INTRO_OUTRO_WINDOW_SEC)
        let bestExitSpan = clipSpan(lastIdx)
        for (let i = lastIdx; i >= 0; i -= 1) {
          const endSec = i + 1 < clips.length ? clips[i + 1].startSec : durationSec
          if (i < lastIdx && endSec < outroFloor) break
          const span = clipSpan(i)
          if (span >= minStableSpanSec(clips[i].bpm)) {
            exitBpm = clips[i].bpm
            break
          }
          if (span > bestExitSpan) {
            bestExitSpan = span
            exitBpm = clips[i].bpm
          }
        }
      }

      return {
        entryBpm,
        exitBpm,
        dynamic:
          Math.abs(entryBpm - exitBpm) > 0.01 ||
          clips.some((c) => Math.abs(c.bpm - entryBpm) > 0.01),
        exactEndpoints: true
      }
    }
  }

  if (Array.isArray(song.dynamicBpms) && song.dynamicBpms.length > 0) {
    const bpms = song.dynamicBpms.filter(validTempo)
    if (bpms.length > 0) {
      return {
        entryBpm: bpms[0],
        exitBpm: bpms[bpms.length - 1],
        dynamic: true,
        exactEndpoints: false
      }
    }
  }

  if (validTempo(song.bpm)) {
    return {
      entryBpm: song.bpm,
      exitBpm: song.bpm,
      dynamic: false,
      exactEndpoints: true
    }
  }

  return { dynamic: !!song.dynamicBpms, exactEndpoints: false }
}

const resolveBoundaryCurveScores = (
  curve: SongEnergyAnalysisV5['energyCurve']
): { headEnergy?: number; tailEnergy?: number } => {
  if (!Array.isArray(curve) || curve.length === 0) return {}
  const valid = curve.filter(
    (point) =>
      point &&
      typeof point.score === 'number' &&
      Number.isFinite(point.score) &&
      point.score >= 0 &&
      point.score <= 100
  )
  if (valid.length === 0) return {}
  if (valid.length === 1) return { headEnergy: valid[0].score, tailEnergy: valid[0].score }
  const headEnergy = valid[0].score * 0.7 + valid[1].score * 0.3
  const last = valid.length - 1
  const tailEnergy = valid[last].score * 0.7 + valid[last - 1].score * 0.3
  return { headEnergy, tailEnergy }
}

const CAMELOT_WHEEL_KEYS = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`]).flat()
const CAMELOT_ID_BY_KEY = new Map<string, number>(
  CAMELOT_WHEEL_KEYS.map((key, index) => [key, index + 1])
)
export const KEY_COUNT = 25 // 0 = unknown, 1..24 = 1A..12B

export const { FUZZY_KEY_COST, MOOD_KEY_COST, FUZZY_HARMONIC, MOOD_HARMONIC } = (() => {
  const fuzzyCost = new Float64Array(KEY_COUNT * KEY_COUNT).fill(1.5)
  const moodCost = new Float64Array(KEY_COUNT * KEY_COUNT).fill(1.5)
  const fuzzyHarm = new Uint8Array(KEY_COUNT * KEY_COUNT)
  const moodHarm = new Uint8Array(KEY_COUNT * KEY_COUNT)
  for (let a = 1; a < KEY_COUNT; a += 1) {
    const keyA = CAMELOT_WHEEL_KEYS[a - 1]
    for (let b = 1; b < KEY_COUNT; b += 1) {
      const keyB = CAMELOT_WHEEL_KEYS[b - 1]
      const idx = a * KEY_COUNT + b
      const fm = harmonyMove(keyA, keyB, 'fuzzy')
      const mm = harmonyMove(keyA, keyB, 'mood')
      fuzzyCost[idx] = harmonyDistance(keyA, keyB, 'fuzzy')
      moodCost[idx] = harmonyDistance(keyA, keyB, 'mood')
      fuzzyHarm[idx] = fm && fm !== 'distant' ? 1 : 0
      moodHarm[idx] = mm && mm !== 'distant' ? 1 : 0
    }
  }
  return {
    FUZZY_KEY_COST: fuzzyCost,
    MOOD_KEY_COST: moodCost,
    FUZZY_HARMONIC: fuzzyHarm,
    MOOD_HARMONIC: moodHarm
  }
})()

export function readOrderTrack(song: SetAutoOrderSong) {
  const available = !song.fileMissing && !song.neteasePendingDownload
  const tempos = available
    ? resolveOrderTrackTempos(song)
    : { entryBpm: undefined, exitBpm: undefined, dynamic: false, exactEndpoints: false }
  const entryLogBpm = tempos.entryBpm !== undefined ? Math.log2(tempos.entryBpm) : undefined
  const exitLogBpm = tempos.exitBpm !== undefined ? Math.log2(tempos.exitBpm) : undefined
  const logBpm =
    entryLogBpm !== undefined && exitLogBpm !== undefined
      ? (entryLogBpm + exitLogBpm) / 2
      : (entryLogBpm ?? exitLogBpm)
  const energy = getSetAutoOrderEnergy(song)
  const validVersion =
    energy !== undefined &&
    Number.isInteger(song.energyAlgorithmVersion) &&
    song.energyAlgorithmVersion! > 0
      ? song.energyAlgorithmVersion
      : undefined
  const boundaryCurve =
    validVersion !== undefined ? resolveBoundaryCurveScores(song.energyAnalysis?.energyCurve) : {}

  const key = available ? normalizeCamelotKey(song.key || '') : ''
  return {
    id: song.setItemId,
    entryBpm: tempos.entryBpm,
    exitBpm: tempos.exitBpm,
    entryLogBpm,
    exitLogBpm,
    logBpm,
    dynamic: tempos.dynamic,
    uncertainDynamic: tempos.dynamic && !tempos.exactEndpoints,
    key,
    keyId: key ? (CAMELOT_ID_BY_KEY.get(key) ?? 0) : 0,
    energy,
    version: validVersion,
    coverage: song.energyAnalysis?.highEnergyCoverageScore,
    drive: song.energyAnalysis?.drivingScore,
    headEnergy: boundaryCurve.headEnergy,
    tailEnergy: boundaryCurve.tailEnergy,
    genres: available
      ? (song.genre || '')
          .split(/[,;/|]/u)
          .map(normalizeTag)
          .filter(Boolean)
      : [],
    artist: available ? normalizeTag(song.artist || '') : ''
  }
}

export type OrderParsedTrack = ReturnType<typeof readOrderTrack>

export function orderKeyDistance(a: string, b: string, harmonyMode: HarmonyMode = 'fuzzy') {
  return harmonyDistance(a, b, harmonyMode)
}

// 对数换算后恰好 8% 的边界会有浮点误差，衔接提示和搜索矩阵共用阈值。
const tempoThreshold = Math.log2(1.08)
const logTolerance = 1e-12
export const isSetOrderOctaveGap = (gap: number) =>
  Math.abs(gap - 1) <= tempoThreshold + logTolerance

export function compareOrderPair(
  a: OrderParsedTrack,
  b: OrderParsedTrack,
  keyPriority = 0.5,
  energyWeight = 0.5,
  harmonyMode: HarmonyMode = 'fuzzy'
) {
  const sameScale = a.version !== undefined && a.version === b.version
  const energyGap = sameScale ? Math.abs(a.energy! - b.energy!) : undefined
  const keyIdx =
    ((a as OrderParsedTrack & { keyId?: number }).keyId ?? CAMELOT_ID_BY_KEY.get(a.key) ?? 0) *
      KEY_COUNT +
    ((b as OrderParsedTrack & { keyId?: number }).keyId ?? CAMELOT_ID_BY_KEY.get(b.key) ?? 0)
  const harmonic = Boolean(harmonyMode === 'mood' ? MOOD_HARMONIC[keyIdx] : FUZZY_HARMONIC[keyIdx])
  const key = harmonyMode === 'mood' ? MOOD_KEY_COST[keyIdx] : FUZZY_KEY_COST[keyIdx]

  const fromLogBpm = a.exitLogBpm ?? a.logBpm
  const toLogBpm = b.entryLogBpm ?? b.logBpm
  let tempo = 1.5
  let hintGap = 0
  let closeTempo = false
  if (fromLogBpm !== undefined && toLogBpm !== undefined) {
    const gap = Math.abs(fromLogBpm - toLogBpm)
    const direct = gap * 24
    const octaveDistance = Math.abs(gap - 1)
    const octave = isSetOrderOctaveGap(gap) ? octaveDistance * 24 + 1.25 : Infinity
    tempo = Math.min(12, direct, octave)
    if (a.uncertainDynamic || b.uncertainDynamic) {
      tempo = (tempo + 1.5) / 2
    } else {
      closeTempo = direct <= 1.1
      if (direct <= octave && gap >= tempoThreshold - logTolerance) hintGap = gap
    }
  }
  const genre =
    !a.genres.length || !b.genres.length
      ? 0.35
      : a.genres.some((g) => b.genres.includes(g))
        ? 0
        : 0.7
  const base =
    (tempo + 0.2 * Math.max(0, tempo - 2) ** 2) * (2 * (1 - keyPriority)) +
    key * (2 * keyPriority) +
    (energyGap === undefined ? 1 : energyGap / 16) * (2 * energyWeight) +
    genre +
    (a.artist && a.artist === b.artist ? 0.45 : 0)

  let variation = 0
  let slope = 0
  let boundaryJump = 0
  if (closeTempo && harmonic && energyGap !== undefined && energyGap <= 5) {
    for (const [left, right] of [
      [a.coverage, b.coverage],
      [a.drive, b.drive]
    ]) {
      if (
        left === undefined ||
        right === undefined ||
        !Number.isFinite(left) ||
        !Number.isFinite(right)
      )
        continue
      variation += Math.abs(right - left)
      slope += right - left
    }
    if (a.tailEnergy !== undefined && b.headEnergy !== undefined) {
      boundaryJump = Math.round(Math.abs(a.tailEnergy - b.headEnergy) * 1.6)
    }
  }
  return {
    base: Math.round(1000 * base) + boundaryJump,
    variation: Math.round(variation),
    slope: Math.round(slope),
    hintGap
  }
}

export function compileOrderPairMatrices(
  tracks: readonly OrderParsedTrack[],
  keyPriority: number,
  energyWeight: number
) {
  const n = tracks.length
  const n2 = n * n
  const fuzzyBaseTable = new Int32Array(n2)
  const moodBaseTable = new Int32Array(n2)
  const variationTable = new Int32Array(n2)
  const slopeTable = new Int32Array(n2)

  if (n <= 1) {
    return { fuzzyBaseTable, moodBaseTable, variationTable, slopeTable }
  }

  const artistIds = new Int32Array(n)
  const artistMap = new Map<string, number>()
  const genreBitsLo = new Uint32Array(n)
  const genreBitsHi = new Uint32Array(n)
  const hasGenres = new Uint8Array(n)
  const genreMap = new Map<string, number>()

  for (let i = 0; i < n; i += 1) {
    const t = tracks[i]
    if (t.artist) {
      let aid = artistMap.get(t.artist)
      if (aid === undefined) {
        aid = artistMap.size + 1
        artistMap.set(t.artist, aid)
      }
      artistIds[i] = aid
    }
    if (t.genres.length > 0) {
      hasGenres[i] = 1
      let lo = 0
      let hi = 0
      for (const g of t.genres) {
        let gid = genreMap.get(g)
        if (gid === undefined) {
          gid = genreMap.size
          genreMap.set(g, gid)
        }
        if (gid < 32) lo |= 1 << gid
        else if (gid < 64) hi |= 1 << (gid - 32)
      }
      genreBitsLo[i] = lo >>> 0
      genreBitsHi[i] = hi >>> 0
    }
  }

  const useBitsetGenres = genreMap.size <= 64
  const tempoMul = 2 * (1 - keyPriority)
  const keyMul = 2 * keyPriority
  const energyMul = 2 * energyWeight

  for (let a = 0; a < n; a += 1) {
    const ta = tracks[a]
    const row = a * n
    const fromLog = ta.exitLogBpm ?? ta.logBpm
    const keyRow = ta.keyId * KEY_COUNT
    const artA = artistIds[a]
    const hasGenA = hasGenres[a]
    const gLoA = genreBitsLo[a]
    const gHiA = genreBitsHi[a]

    for (let b = 0; b < n; b += 1) {
      if (a === b) continue
      const tb = tracks[b]
      const idx = row + b
      const sameScale = ta.version !== undefined && ta.version === tb.version
      const energyGap = sameScale ? Math.abs(ta.energy! - tb.energy!) : undefined

      const toLog = tb.entryLogBpm ?? tb.logBpm
      let tempo = 1.5
      let closeTempo = false
      if (fromLog !== undefined && toLog !== undefined) {
        const gap = Math.abs(fromLog - toLog)
        const direct = gap * 24
        const octDist = Math.abs(gap - 1)
        const octave = isSetOrderOctaveGap(gap) ? octDist * 24 + 1.25 : Infinity
        tempo = Math.min(12, direct, octave)
        if (ta.uncertainDynamic || tb.uncertainDynamic) {
          tempo = (tempo + 1.5) / 2
        } else {
          closeTempo = direct <= 1.1
        }
      }

      let genreCost = 0.35
      if (hasGenA && hasGenres[b]) {
        const shared = useBitsetGenres
          ? (gLoA & genreBitsLo[b]) !== 0 || (gHiA & genreBitsHi[b]) !== 0
          : ta.genres.some((g) => tb.genres.includes(g))
        genreCost = shared ? 0 : 0.7
      }

      const nonKeyBase =
        (tempo + 0.2 * Math.max(0, tempo - 2) ** 2) * tempoMul +
        (energyGap === undefined ? 1 : energyGap / 16) * energyMul +
        genreCost +
        (artA !== 0 && artA === artistIds[b] ? 0.45 : 0)

      const kIdx = keyRow + tb.keyId
      let fBase = Math.round(1000 * (nonKeyBase + FUZZY_KEY_COST[kIdx] * keyMul))
      let mBase = Math.round(1000 * (nonKeyBase + MOOD_KEY_COST[kIdx] * keyMul))

      if (closeTempo && energyGap !== undefined && energyGap <= 5) {
        let variation = 0
        let slope = 0
        if (
          ta.coverage !== undefined &&
          tb.coverage !== undefined &&
          Number.isFinite(ta.coverage) &&
          Number.isFinite(tb.coverage)
        ) {
          variation += Math.abs(tb.coverage - ta.coverage)
          slope += tb.coverage - ta.coverage
        }
        if (
          ta.drive !== undefined &&
          tb.drive !== undefined &&
          Number.isFinite(ta.drive) &&
          Number.isFinite(tb.drive)
        ) {
          variation += Math.abs(tb.drive - ta.drive)
          slope += tb.drive - ta.drive
        }
        const bJump =
          ta.tailEnergy !== undefined && tb.headEnergy !== undefined
            ? Math.round(Math.abs(ta.tailEnergy - tb.headEnergy) * 1.6)
            : 0

        if (FUZZY_HARMONIC[kIdx]) {
          fBase += bJump
        }
        if (MOOD_HARMONIC[kIdx]) {
          mBase += bJump
        }
        variationTable[idx] = Math.round(variation)
        slopeTable[idx] = Math.round(slope)
      }

      fuzzyBaseTable[idx] = fBase
      moodBaseTable[idx] = mBase
    }
  }

  return { fuzzyBaseTable, moodBaseTable, variationTable, slopeTable }
}
