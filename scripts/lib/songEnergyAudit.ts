import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseEnv } from 'node:util'
import Database from 'better-sqlite3'
import {
  buildSongEnergyBeatLinesFromMap,
  SONG_ENERGY_ANALYSIS_SAMPLE_RATE as sampleRate
} from '../../src/main/workers/songEnergyModel'
import { convertDynamicTimelineGridMapToAudio } from '../../src/shared/dynamicBeatGridCoordinates'
import {
  normalizeSongBeatGridMapV2,
  projectSongBeatGridMapV2ToFixedGrid
} from '../../src/shared/songBeatGridMapV2'
import { hashEnergyBenchmarkAudio } from './songEnergyBenchmarkInputs'
import { compareSongEnergy, decodeEnergyPcm, UnscoredEnergyError } from './songEnergyComparison'
import {
  attenuateBass,
  bassAtOriginalGain,
  runEnergyControls,
  type LevelCandidate,
  type EnergyControls
} from './songEnergyAuditControls'

type Row = {
  list_root: string
  file_path: string
  size: number
  mtime_ms: number
  info_json: string
}
type Input = {
  beatGridMap?: unknown
  timeBasisOffsetMs?: unknown
  genre?: unknown
  title?: unknown
  artist?: unknown
}

export const readEnergyLibrary = () => {
  const config = parseEnv(readFileSync('.env', 'utf8'))
  const configured = config.FRKB_BENCHMARK_DATABASE_ROOT || config.FRKB_DEV_DATABASE_URL
  if (!configured || !isAbsolute(configured)) throw new Error('请在 .env 指定曲库绝对路径')
  const root = realpathSync(configured)
  const db = new Database(join(root, 'FRKB.database.sqlite'), {
    readonly: true,
    fileMustExist: true
  })
  try {
    const rows = db
      .prepare<Row>(
        'SELECT list_root, file_path, size, mtime_ms, info_json FROM song_cache ORDER BY list_root, file_path'
      )
      .all()
    return { root, rows }
  } finally {
    db.close()
  }
}

// Resolve both lexical and physical paths before opening audio. Never traverse
// library links into an unrelated collection or a benchmark intake directory.
const inLibrary = (root: string, path: string) => {
  const parts = relative(root, path).toLowerCase().split(sep)
  return (
    parts[0] === 'library' &&
    ['curatedlibrary', 'filterlibrary'].includes(parts[1]) &&
    !parts.some((part) => ['sealed-intake', 'upan', 'test', 'needreview', 'review'].includes(part))
  )
}

const unchanged = (file: string, row: Row) => {
  const stat = statSync(file, { throwIfNoEntry: false })
  return stat?.isFile() && stat.size === row.size && Math.abs(stat.mtimeMs - row.mtime_ms) <= 1
}

export function auditInput(root: string, row: Row) {
  const file = resolve(root, row.list_root, row.file_path)
  if (!inLibrary(root, file)) return 'outOfScope'
  if (!statSync(file, { throwIfNoEntry: false })) return 'staleOrMissing'
  const path = realpathSync(file)
  if (!inLibrary(root, path)) return 'outOfScope'
  if (!unchanged(path, row)) return 'staleOrMissing'
  let info: Input
  try {
    info = JSON.parse(row.info_json)
  } catch {
    return 'invalidCache'
  }
  const raw = info?.beatGridMap
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('clips' in raw) ||
    !Array.isArray(raw.clips) ||
    !raw.clips.every((clip: unknown) => {
      if (!clip || typeof clip !== 'object') return false
      const c = clip as Record<string, unknown>
      return (
        [c.startSec, c.anchorSec, c.downbeatBeatOffset].every(Number.isFinite) &&
        typeof c.bpm === 'number' &&
        c.bpm >= 20 &&
        c.bpm <= 300
      )
    })
  )
    return 'invalidGrid'
  const map = normalizeSongBeatGridMapV2(raw, { allowSingleClip: true })
  const grid = projectSongBeatGridMapV2ToFixedGrid(map)
  if (!map || !grid) return 'invalidGrid'
  const genre = typeof info.genre === 'string' && info.genre.trim() ? info.genre.trim() : '未标注'
  const label = [info.artist, info.title]
    .filter((v) => typeof v === 'string' && v.trim())
    .join(' - ')
  return { path, label, genre, map, grid, offset: info.timeBasisOffsetMs }
}

// Partition into disjoint regions. Rebase the first beat at each cut to avoid
// introducing a phase shift. Keep the source time for every excerpt.
export async function sampleEnergyControls(
  pcm: Float32Array,
  grid: { bpm: number; firstBeatMs: number },
  candidate?: LevelCandidate
) {
  const period = 60000 / grid.bpm
  const length = Math.round((128 * period * sampleRate) / 1000)
  const regions = pcm.length >= 3 * length ? 3 : 1
  const clips: EnergyControls[] = []
  for (let i = 0; i < regions; i++) {
    const start = Math.floor((pcm.length * i) / regions)
    const end = Math.floor((pcm.length * (i + 1)) / regions)
    const phase = (grid.firstBeatMs - (start * 1000) / sampleRate) % period
    const firstBeatMs = phase < 0 ? phase + period : phase
    const clip = await runEnergyControls(
      pcm.subarray(start, end),
      { bpm: grid.bpm, firstBeatMs },
      candidate
    )
    if (clip) clips.push({ ...clip, startSec: start / sampleRate + clip.startSec })
  }
  return { clips, missing: regions - clips.length }
}

const maxSec = 20 * 60

type Seen = { files: Map<string, string>; decoded: Set<string> }

async function scoreRow(root: string, row: Row, seen: Seen) {
  const input = auditInput(root, row)
  if (typeof input === 'string') return input
  const { path, map, grid, genre, label, offset } = input
  const sha256 = await hashEnergyBenchmarkAudio(path)
  const dynamic = map.clips.length > 1
  const signature = dynamic ? map.signature + ':' + String(offset) : map.signature
  const previous = seen.files.get(sha256)
  if (previous) return previous === signature ? 'duplicateFile' : 'duplicateFileOtherGrid'
  const pcm = decodeEnergyPcm(path, maxSec + 1)
  if (!unchanged(path, row)) return 'changedDuringRead'
  if (pcm.length > maxSec * sampleRate) return 'over20Minutes'
  const duration = pcm.length / sampleRate
  const pcmSha256 = createHash('sha256').update(pcm).digest('hex')
  if (seen.decoded.has(pcmSha256)) return 'duplicatePcm'
  let beatGridMapAudio
  if (dynamic) {
    if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0) return 'invalidOffset'
    const conversion = convertDynamicTimelineGridMapToAudio({
      beatGridMap: map,
      audioDurationSec: duration,
      timelineDurationSec: duration + offset / 1000,
      timeBasisOffsetMs: offset
    })
    if (conversion.status === 'error' || !buildSongEnergyBeatLinesFromMap(conversion.map, duration))
      return 'invalidDynamicGrid'
    beatGridMapAudio = conversion.map
  }
  const timeline = dynamic ? { bpm: grid.bpm, beatGridMapAudio } : grid
  const scores = await compareSongEnergy(pcm, timeline)
  const filtered = attenuateBass(pcm)
  const lowCut = await compareSongEnergy(filtered, timeline).catch((error: unknown) => {
    if (error instanceof UnscoredEnergyError) return null
    throw error
  })
  const fixedGainEnergy = lowCut ? bassAtOriginalGain(pcm, filtered, timeline) : null
  const { clips, missing } = dynamic
    ? { clips: [], missing: 0 }
    : await sampleEnergyControls(pcm, grid)
  seen.files.set(sha256, signature)
  seen.decoded.add(pcmSha256)
  return {
    sha256,
    pcmSha256,
    label: label || sha256.slice(0, 12),
    genre,
    gridSignature: map.signature,
    bpm: grid.bpm,
    firstBeatMs: grid.firstBeatMs,
    dynamic,
    audioGridSignature: beatGridMapAudio?.signature,
    duration,
    ...scores,
    lowCut,
    fixedGainEnergy,
    clips,
    missing
  }
}

export type EnergyAuditTrack = Exclude<Awaited<ReturnType<typeof scoreRow>>, string>

export async function auditEnergyLibrary(root: string, rows: Row[], limit = Infinity) {
  const seen: Seen = { files: new Map(), decoded: new Set() }
  const tracks: EnergyAuditTrack[] = []
  const skipped: Record<string, number> = {}
  let scanned = 0
  for (const row of rows) {
    if (tracks.length >= limit) break
    scanned += 1
    const result = await scoreRow(root, row, seen).catch((error: unknown) => {
      if (error instanceof UnscoredEnergyError) return 'unscored'
      if (
        error instanceof Error &&
        'code' in error &&
        ['ENOENT', 'EACCES', 'EBUSY', 'EPERM'].includes(String(error.code))
      )
        return 'unreadable'
      throw error
    })
    if (typeof result === 'string') {
      skipped[result] = (skipped[result] ?? 0) + 1
    } else {
      tracks.push(result)
      process.stderr.write(
        '[' + scanned + '/' + rows.length + '] ' + result.sha256.slice(0, 10) + '\n'
      )
    }
  }
  if (!tracks.length) throw new Error('没有可评测的曲目 ' + JSON.stringify(skipped))
  return { sampleRate, gainDb: 0, inventory: { rows: rows.length, scanned, skipped }, tracks }
}
export type EnergyAudit = Awaited<ReturnType<typeof auditEnergyLibrary>>
