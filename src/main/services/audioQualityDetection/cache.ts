import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { AudioQualityDetectionResult } from '../../../shared/audioQualityDetection'
import { summarizeAudioQualityOverall } from '../../../shared/audioQualityDetection'
import type { AudioQualityUpdate, CollectionHealthQuality } from '../../../shared/collectionHealth'
import { mainFilePathKey } from '../../filePathComparison'
import { getLibraryDb, isCurrentLibraryDb, type SqliteDatabase } from '../../libraryDb'
import { log } from '../../log'
import { fileRevision } from '../trackFileRevision'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import { measureQualityOffThread } from './worker'

// 采样窗口、分析判据、图形编码任一变化均需升级，旧记录不再作为选优依据。
const VERSION = 1
type SummaryRow = { file_path_key: string; revision: string; summary: string }
type QualityRow = SummaryRow & { details: string; spectrum: Buffer }

type UpdateSender = (db: SqliteDatabase, update: AudioQualityUpdate) => void
let sendUpdate: UpdateSender | undefined
export function setAudioQualityUpdateSender(sender: UpdateSender | undefined) {
  sendUpdate = sender
}

export const qualitySummary = ({ overall, checks, cutoffHz }: AudioQualityDetectionResult) => ({
  overall,
  checks,
  cutoffHz
})

function readSummary(json: string): CollectionHealthQuality | null {
  try {
    const data: CollectionHealthQuality = JSON.parse(json)
    if (!['looksOk', 'inconclusive', 'suspicious'].includes(data.overall)) return null
    if (
      !Array.isArray(data.checks) ||
      !['fakeLossless', 'fakeHighBitrate', 'fakeHiRes', 'fake24Bit'].every((kind) =>
        data.checks.some((c) => c?.kind === kind)
      ) ||
      data.checks.length !== 4 ||
      !data.checks.every((c) =>
        ['pass', 'inconclusive', 'fail', 'notApplicable'].includes(c.verdict)
      )
    )
      return null
    if (data.overall !== summarizeAudioQualityOverall(data.checks)) return null
    if (data.cutoffHz !== null && !Number.isFinite(data.cutoffHz)) return null
    return data
  } catch {
    return null
  }
}

async function revisionOf(filePath: string) {
  const info = await stat(filePath)
  if (!info.isFile()) throw Error('AUDIO_QUALITY_INVALID_FILE')
  return JSON.stringify(fileRevision(info))
}

/** 只为已经测过的文件核对磁盘状态；体检启动不会解码、不会一次性打开整库文件。 */
export async function readQualitySummaries(
  files: readonly string[],
  stopped: () => boolean
): Promise<Map<string, CollectionHealthQuality>> {
  const results = new Map<string, CollectionHealthQuality>()
  const db = getLibraryDb()
  if (!db || !files.length) return results
  const pageSize = 128
  const query = db.prepare<SummaryRow>(
    `SELECT file_path_key, revision, summary FROM audio_quality_cache
      WHERE version=? AND file_path_key IN (${Array(pageSize).fill('?').join(',')})`
  )
  for (let start = 0; start < files.length; start += pageSize) {
    if (stopped() || !isCurrentLibraryDb(db)) break
    const page = files.slice(start, start + pageSize)
    const paths = new Map(page.map((file) => [mainFilePathKey(file), file]))
    const keys = [...paths.keys()]
    while (keys.length < pageSize) keys.push('')
    const rows = query.all(VERSION, ...keys)
    for (let i = 0; i < rows.length; i += 8) {
      if (stopped()) return results
      await Promise.all(
        rows.slice(i, i + 8).map(async (row) => {
          const file = paths.get(row.file_path_key)
          if (!file || row.revision !== (await revisionOf(file).catch(() => null))) return
          const summary = readSummary(row.summary)
          if (summary) results.set(row.file_path_key, summary)
        })
      )
    }
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  return isCurrentLibraryDb(db) ? results : new Map()
}

function asResult(row: QualityRow, filePath: string): AudioQualityDetectionResult | null {
  const summary = readSummary(row.summary)
  if (!summary || !row.spectrum.length || row.spectrum.length % 8) return null
  const spectrum: AudioQualityDetectionResult['spectrum'] = []
  for (let i = 0; i < row.spectrum.length; i += 8) {
    spectrum.push({ x: row.spectrum.readFloatLE(i), db: row.spectrum.readFloatLE(i + 4) })
  }
  const { meta, evidence } = JSON.parse(row.details)
  if (!meta || !evidence) return null
  return { filePath, meta, evidence, spectrum, ...summary }
}

/** 仅显示用的曲线按两列 float32 保存。判据与原始测量数字不进行量化。 */
function encodeSpectrum(points: AudioQualityDetectionResult['spectrum']) {
  const packed = Buffer.allocUnsafe(points.length * 8)
  points.forEach(({ x, db }, i) => {
    packed.writeFloatLE(x, i * 8)
    packed.writeFloatLE(db, i * 8 + 4)
  })
  return packed
}

export async function detectQuality(
  input: string,
  options: { signal?: AbortSignal; force?: boolean } = {}
): Promise<AudioQualityDetectionResult> {
  const filePath = path.resolve(input)
  const key = mainFilePathKey(filePath)
  const revision = await revisionOf(filePath)
  const db = getLibraryDb()
  const { signal, force } = options
  signal?.throwIfAborted()
  try {
    if (!force && db) {
      const row = db
        .prepare<QualityRow>(
          'SELECT * FROM audio_quality_cache WHERE file_path_key=? AND version=? AND revision=?'
        )
        .get(key, VERSION, revision)
      const cached = row && asResult(row, filePath)
      if (cached) return cached
    }
  } catch (error) {
    log.error('[audio-quality] cache read failed', error)
  }
  const result = await measureQualityOffThread(filePath, signal).catch((error) => {
    // 用户取消时保留上次完整的判断，实际重测失败后才将旧结论作废。
    if (
      force &&
      !signal?.aborted &&
      db &&
      isCurrentLibraryDb(db) &&
      !isLibraryMergeMutationLocked()
    ) {
      db.prepare('DELETE FROM audio_quality_cache WHERE file_path_key=? AND revision=?').run(
        key,
        revision
      )
      sendUpdate?.(db, { filePath, quality: null })
    }
    throw error
  })
  signal?.throwIfAborted()
  if (revision !== (await revisionOf(filePath))) throw Error('AUDIO_QUALITY_FILE_CHANGED')
  signal?.throwIfAborted()
  if (db && isCurrentLibraryDb(db) && !isLibraryMergeMutationLocked()) {
    try {
      const quality = qualitySummary(result)
      db.prepare(
        `INSERT OR REPLACE INTO audio_quality_cache
         (file_path_key, version, revision, summary, details, spectrum)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        key,
        VERSION,
        revision,
        JSON.stringify(quality),
        JSON.stringify({ meta: result.meta, evidence: result.evidence }),
        encodeSpectrum(result.spectrum)
      )
      sendUpdate?.(db, { filePath, quality })
    } catch (error) {
      log.error('[audio-quality] cache write failed', error)
    }
  }
  return result
}
