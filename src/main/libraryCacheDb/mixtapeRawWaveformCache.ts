import { getLibraryDb } from '../libraryDb'
import { log } from '../log'
import { toNumber } from './pathResolvers'
import {
  deleteWaveformCacheRowsByKeys,
  isWaveformCacheStatFresh,
  migrateLegacyWaveformHitInPlace,
  normalizeWaveformCacheBlob as normalizeBlob,
  queryWaveformCacheRowWithLegacy,
  resolveWaveformCachePathKeys
} from './waveformCacheShared'

type RawWaveformCacheMeta = {
  size: number
  mtimeMs: number
  version: number
  sampleRate: number
  rate: number
  duration: number
  frames: number
}

export type MixtapeRawWaveformData = {
  duration: number
  sampleRate: number
  rate: number
  frames: number
  minLeft: Buffer
  maxLeft: Buffer
  minRight: Buffer
  maxRight: Buffer
  meanLeft: Buffer
  meanRight: Buffer
  rmsLeft: Buffer
  rmsRight: Buffer
}

const MIXTAPE_RAW_WAVEFORM_TABLE = 'mixtape_raw_waveform_cache'
const MIXTAPE_RAW_WAVEFORM_CACHE_VERSION = 3

function normalizeRawWaveformMeta(
  row: Record<string, unknown> | null | undefined
): RawWaveformCacheMeta | null {
  if (!row) return null
  const size = toNumber(row.size)
  const mtimeMs = toNumber(row.mtime_ms)
  const version = toNumber(row.version)
  const sampleRate = toNumber(row.sample_rate)
  const rate = toNumber(row.rate)
  const duration = toNumber(row.duration)
  const frames = toNumber(row.frames)
  if (
    size === null ||
    mtimeMs === null ||
    version === null ||
    sampleRate === null ||
    rate === null ||
    duration === null ||
    frames === null
  ) {
    return null
  }
  if (frames <= 0) return null
  return { size, mtimeMs, version, sampleRate, rate, duration, frames }
}

export async function loadMixtapeRawWaveformCacheData(
  listRoot: string,
  filePath: string,
  stat: { size: number; mtimeMs: number }
): Promise<MixtapeRawWaveformData | null | undefined> {
  const db = getLibraryDb()
  if (!db) return undefined
  const keys = resolveWaveformCachePathKeys(listRoot, filePath)
  if (!keys) return undefined

  try {
    const found = queryWaveformCacheRowWithLegacy<Record<string, unknown>>(
      db,
      MIXTAPE_RAW_WAVEFORM_TABLE,
      'size, mtime_ms, version, sample_rate, rate, duration, frames, min_left, max_left, min_right, max_right, mean_left, mean_right, rms_left, rms_right',
      keys
    )
    if (!found) {
      return null
    }
    const { row, hitListRoot, hitFilePath, legacyHit } = found
    const meta = normalizeRawWaveformMeta(row)
    if (!meta || meta.version !== MIXTAPE_RAW_WAVEFORM_CACHE_VERSION) {
      await removeMixtapeRawWaveformCacheEntry(listRoot, filePath)
      return null
    }
    if (!isWaveformCacheStatFresh(meta, stat)) {
      await removeMixtapeRawWaveformCacheEntry(listRoot, filePath)
      return null
    }

    const minLeft = normalizeBlob(row.min_left)
    const maxLeft = normalizeBlob(row.max_left)
    const minRight = normalizeBlob(row.min_right)
    const maxRight = normalizeBlob(row.max_right)
    const meanLeft = normalizeBlob(row.mean_left)
    const meanRight = normalizeBlob(row.mean_right)
    const rmsLeft = normalizeBlob(row.rms_left)
    const rmsRight = normalizeBlob(row.rms_right)
    if (
      !minLeft ||
      !maxLeft ||
      !minRight ||
      !maxRight ||
      !meanLeft ||
      !meanRight ||
      !rmsLeft ||
      !rmsRight
    ) {
      await removeMixtapeRawWaveformCacheEntry(listRoot, filePath)
      return null
    }

    if (legacyHit && keys.isRelativeKey) {
      try {
        if (
          !migrateLegacyWaveformHitInPlace(
            db,
            MIXTAPE_RAW_WAVEFORM_TABLE,
            keys,
            hitListRoot,
            hitFilePath
          )
        ) {
          await upsertMixtapeRawWaveformCacheEntry(listRoot, filePath, stat, {
            duration: meta.duration,
            sampleRate: meta.sampleRate,
            rate: meta.rate,
            frames: meta.frames,
            minLeft,
            maxLeft,
            minRight,
            maxRight,
            meanLeft,
            meanRight,
            rmsLeft,
            rmsRight
          })
        }
      } catch {}
    }

    return {
      duration: meta.duration,
      sampleRate: meta.sampleRate,
      rate: meta.rate,
      frames: meta.frames,
      minLeft,
      maxLeft,
      minRight,
      maxRight,
      meanLeft,
      meanRight,
      rmsLeft,
      rmsRight
    }
  } catch (error) {
    log.error('[sqlite] mixtape raw waveform cache load failed', error)
    return undefined
  }
}

export async function upsertMixtapeRawWaveformCacheEntry(
  listRoot: string,
  filePath: string,
  stat: { size: number; mtimeMs: number },
  data: MixtapeRawWaveformData
): Promise<boolean> {
  const db = getLibraryDb()
  if (!db) return false
  const keys = resolveWaveformCachePathKeys(listRoot, filePath)
  if (!keys) return false
  if (!Number.isFinite(stat?.size) || !Number.isFinite(stat?.mtimeMs)) return false
  if (!Number.isFinite(data?.sampleRate) || data.sampleRate <= 0) return false
  if (!Number.isFinite(data?.rate) || data.rate <= 0) return false
  if (!Number.isFinite(data?.duration) || data.duration <= 0) return false
  if (!Number.isFinite(data?.frames) || data.frames <= 0) return false

  const minLeft = normalizeBlob(data.minLeft)
  const maxLeft = normalizeBlob(data.maxLeft)
  const minRight = normalizeBlob(data.minRight)
  const maxRight = normalizeBlob(data.maxRight)
  const meanLeft = normalizeBlob(data.meanLeft)
  const meanRight = normalizeBlob(data.meanRight)
  const rmsLeft = normalizeBlob(data.rmsLeft)
  const rmsRight = normalizeBlob(data.rmsRight)
  if (
    !minLeft ||
    !maxLeft ||
    !minRight ||
    !maxRight ||
    !meanLeft ||
    !meanRight ||
    !rmsLeft ||
    !rmsRight
  ) {
    return false
  }

  try {
    db.prepare(
      `INSERT INTO ${MIXTAPE_RAW_WAVEFORM_TABLE} (list_root, file_path, size, mtime_ms, version, sample_rate, rate, duration, frames, min_left, max_left, min_right, max_right, mean_left, mean_right, rms_left, rms_right) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(list_root, file_path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, version = excluded.version, sample_rate = excluded.sample_rate, rate = excluded.rate, duration = excluded.duration, frames = excluded.frames, min_left = excluded.min_left, max_left = excluded.max_left, min_right = excluded.min_right, max_right = excluded.max_right, mean_left = excluded.mean_left, mean_right = excluded.mean_right, rms_left = excluded.rms_left, rms_right = excluded.rms_right`
    ).run(
      keys.listRootKey,
      keys.fileKey,
      stat.size,
      stat.mtimeMs,
      MIXTAPE_RAW_WAVEFORM_CACHE_VERSION,
      data.sampleRate,
      data.rate,
      data.duration,
      data.frames,
      minLeft,
      maxLeft,
      minRight,
      maxRight,
      meanLeft,
      meanRight,
      rmsLeft,
      rmsRight
    )
    deleteWaveformCacheRowsByKeys(db, MIXTAPE_RAW_WAVEFORM_TABLE, keys, false)
    return true
  } catch (error) {
    log.error('[sqlite] mixtape raw waveform cache upsert failed', error)
    return false
  }
}

export async function removeMixtapeRawWaveformCacheEntry(
  listRoot: string,
  filePath: string
): Promise<boolean> {
  const db = getLibraryDb()
  if (!db) return false
  const keys = resolveWaveformCachePathKeys(listRoot, filePath)
  if (!keys) return false
  try {
    deleteWaveformCacheRowsByKeys(db, MIXTAPE_RAW_WAVEFORM_TABLE, keys)
    return true
  } catch (error) {
    log.error('[sqlite] mixtape raw waveform cache delete failed', error)
    return false
  }
}
