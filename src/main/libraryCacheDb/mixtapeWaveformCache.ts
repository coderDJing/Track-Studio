import { getLibraryDb } from '../libraryDb'
import { log } from '../log'
import {
  decodeMixxxWaveformData,
  encodeMixxxWaveformData,
  MIXXX_MIXTAPE_WAVEFORM_CACHE_VERSION,
  type MixxxWaveformData
} from '../waveformCodec'
import { toNumber } from './pathResolvers'
import {
  deleteWaveformCacheRowsByKeys,
  isWaveformCacheStatFresh,
  migrateLegacyWaveformHitInPlace,
  normalizeWaveformCacheBlob,
  queryWaveformCacheRowWithLegacy,
  resolveWaveformCachePathKeys
} from './waveformCacheShared'

type WaveformCacheMeta = {
  size: number
  mtimeMs: number
  version: number
  sampleRate: number
  step: number
  duration: number
  frames: number
}

const MIXTAPE_WAVEFORM_TABLE = 'mixtape_waveform_cache'

function normalizeWaveformMeta(
  row: Record<string, unknown> | null | undefined
): WaveformCacheMeta | null {
  if (!row) return null
  const size = toNumber(row.size)
  const mtimeMs = toNumber(row.mtime_ms)
  const version = toNumber(row.version)
  const sampleRate = toNumber(row.sample_rate)
  const step = toNumber(row.step)
  const duration = toNumber(row.duration)
  const frames = toNumber(row.frames)
  if (
    size === null ||
    mtimeMs === null ||
    version === null ||
    sampleRate === null ||
    step === null ||
    duration === null ||
    frames === null
  ) {
    return null
  }
  if (frames <= 0) return null
  return { size, mtimeMs, version, sampleRate, step, duration, frames }
}

export async function loadMixtapeWaveformCacheData(
  listRoot: string,
  filePath: string,
  stat: { size: number; mtimeMs: number }
): Promise<MixxxWaveformData | null | undefined> {
  const db = getLibraryDb()
  if (!db) return undefined
  const keys = resolveWaveformCachePathKeys(listRoot, filePath)
  if (!keys) return undefined

  try {
    const found = queryWaveformCacheRowWithLegacy<Record<string, unknown>>(
      db,
      MIXTAPE_WAVEFORM_TABLE,
      'size, mtime_ms, version, sample_rate, step, duration, frames, data',
      keys
    )
    if (!found || found.row.data === undefined) {
      return null
    }
    const { row, hitListRoot, hitFilePath, legacyHit } = found
    const meta = normalizeWaveformMeta(row)
    if (!meta || meta.version !== MIXXX_MIXTAPE_WAVEFORM_CACHE_VERSION) {
      await removeMixtapeWaveformCacheEntry(listRoot, filePath)
      return null
    }
    if (!isWaveformCacheStatFresh(meta, stat)) {
      await removeMixtapeWaveformCacheEntry(listRoot, filePath)
      return null
    }
    const payload = normalizeWaveformCacheBlob(row.data)
    if (!payload) {
      await removeMixtapeWaveformCacheEntry(listRoot, filePath)
      return null
    }
    const decoded = decodeMixxxWaveformData(
      {
        sampleRate: meta.sampleRate,
        step: meta.step,
        duration: meta.duration,
        frames: meta.frames
      },
      payload
    )
    if (!decoded) {
      await removeMixtapeWaveformCacheEntry(listRoot, filePath)
      return null
    }
    if (legacyHit && keys.isRelativeKey) {
      try {
        if (
          !migrateLegacyWaveformHitInPlace(
            db,
            MIXTAPE_WAVEFORM_TABLE,
            keys,
            hitListRoot,
            hitFilePath
          )
        ) {
          await upsertMixtapeWaveformCacheEntry(listRoot, filePath, stat, decoded)
        }
      } catch {}
    }
    return decoded
  } catch (error) {
    log.error('[sqlite] mixtape waveform cache load failed', error)
    return undefined
  }
}

export async function upsertMixtapeWaveformCacheEntry(
  listRoot: string,
  filePath: string,
  stat: { size: number; mtimeMs: number },
  data: MixxxWaveformData
): Promise<boolean> {
  const db = getLibraryDb()
  if (!db) return false
  const keys = resolveWaveformCachePathKeys(listRoot, filePath)
  if (!keys) return false
  if (!Number.isFinite(stat?.size) || !Number.isFinite(stat?.mtimeMs)) return false
  if (!Number.isFinite(data?.sampleRate) || data.sampleRate <= 0) return false
  if (!Number.isFinite(data?.step) || data.step <= 0) return false
  if (!Number.isFinite(data?.duration) || data.duration <= 0) return false
  const encoded = encodeMixxxWaveformData(data)
  if (!encoded) return false
  try {
    db.prepare(
      `INSERT INTO ${MIXTAPE_WAVEFORM_TABLE} (list_root, file_path, size, mtime_ms, version, sample_rate, step, duration, frames, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(list_root, file_path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, version = excluded.version, sample_rate = excluded.sample_rate, step = excluded.step, duration = excluded.duration, frames = excluded.frames, data = excluded.data`
    ).run(
      keys.listRootKey,
      keys.fileKey,
      stat.size,
      stat.mtimeMs,
      MIXXX_MIXTAPE_WAVEFORM_CACHE_VERSION,
      data.sampleRate,
      data.step,
      data.duration,
      encoded.frames,
      encoded.payload
    )
    deleteWaveformCacheRowsByKeys(db, MIXTAPE_WAVEFORM_TABLE, keys, false)
    return true
  } catch (error) {
    log.error('[sqlite] mixtape waveform cache upsert failed', error)
    return false
  }
}

export async function removeMixtapeWaveformCacheEntry(
  listRoot: string,
  filePath: string
): Promise<boolean> {
  const db = getLibraryDb()
  if (!db) return false
  const keys = resolveWaveformCachePathKeys(listRoot, filePath)
  if (!keys) return false
  try {
    deleteWaveformCacheRowsByKeys(db, MIXTAPE_WAVEFORM_TABLE, keys)
    return true
  } catch (error) {
    log.error('[sqlite] mixtape waveform cache delete failed', error)
    return false
  }
}
