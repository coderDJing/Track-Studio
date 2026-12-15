import type { SqliteDatabase } from '../libraryDb'
import {
  normalizeRoot,
  resolveAbsoluteListRoot,
  resolveFilePathInput,
  resolveListRootInput
} from './pathResolvers'

export type WaveformCachePathKeys = {
  listRootKey: string
  listRootAbs: string
  isRelativeKey: boolean
  fileKey: string
  fileKeyRaw?: string
  legacyListRoot?: string
  legacyFilePath?: string
}

export type WaveformCacheLookupResult<T extends Record<string, unknown>> = {
  row: T
  hitListRoot: string
  hitFilePath: string
  legacyHit: boolean
}

export function resolveWaveformCachePathKeys(
  listRoot: string,
  filePath: string
): WaveformCachePathKeys | null {
  if (!listRoot || !filePath) return null
  const resolvedRoot = resolveListRootInput(listRoot)
  if (!resolvedRoot) return null
  const listRootKey = resolvedRoot.key
  const listRootAbs = resolvedRoot.abs || resolveAbsoluteListRoot(listRootKey)
  const resolvedFile = resolveFilePathInput(listRootAbs, filePath)
  if (!resolvedFile) return null
  const legacyListRoot =
    resolvedRoot.legacyAbs && resolvedRoot.legacyAbs !== listRootKey
      ? resolvedRoot.legacyAbs
      : undefined
  return {
    listRootKey,
    listRootAbs,
    isRelativeKey: resolvedRoot.isRelativeKey,
    fileKey: resolvedFile.key,
    fileKeyRaw: resolvedFile.keyRaw,
    legacyListRoot,
    legacyFilePath: resolvedFile.legacyAbs
  }
}

export function isWaveformCacheStatFresh(
  meta: { size: number; mtimeMs: number },
  stat: { size: number; mtimeMs: number }
): boolean {
  return meta.size === stat.size && Math.abs(meta.mtimeMs - stat.mtimeMs) <= 1
}

export function normalizeWaveformCacheBlob(value: unknown): Buffer | null {
  if (!value) return null
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value)
  return null
}

export function queryWaveformCacheRowWithLegacy<T extends Record<string, unknown>>(
  db: SqliteDatabase,
  table: string,
  columns: string,
  keys: WaveformCachePathKeys
): WaveformCacheLookupResult<T> | null {
  const stmt = db.prepare<T>(
    `SELECT ${columns} FROM ${table} WHERE list_root = ? AND file_path = ?`
  )
  const direct = stmt.get(keys.listRootKey, keys.fileKey)
  if (direct) {
    return {
      row: direct,
      hitListRoot: keys.listRootKey,
      hitFilePath: keys.fileKey,
      legacyHit: false
    }
  }
  if (keys.fileKeyRaw) {
    const raw = stmt.get(keys.listRootKey, keys.fileKeyRaw)
    if (raw) {
      return {
        row: raw,
        hitListRoot: keys.listRootKey,
        hitFilePath: keys.fileKeyRaw,
        legacyHit: true
      }
    }
  }
  if (keys.legacyListRoot && keys.legacyFilePath) {
    const legacy = stmt.get(keys.legacyListRoot, keys.legacyFilePath)
    if (legacy) {
      return {
        row: legacy,
        hitListRoot: keys.legacyListRoot,
        hitFilePath: keys.legacyFilePath,
        legacyHit: true
      }
    }
  }
  return null
}

export function deleteWaveformCacheRowsByKeys(
  db: SqliteDatabase,
  table: string,
  keys: WaveformCachePathKeys,
  includePrimary = true
): void {
  const del = db.prepare(`DELETE FROM ${table} WHERE list_root = ? AND file_path = ?`)
  if (includePrimary) del.run(keys.listRootKey, keys.fileKey)
  if (keys.fileKeyRaw && (includePrimary || keys.fileKeyRaw !== keys.fileKey)) {
    del.run(keys.listRootKey, keys.fileKeyRaw)
  }
  if (keys.legacyListRoot && keys.legacyFilePath) {
    del.run(keys.legacyListRoot, keys.legacyFilePath)
  }
}

export function migrateLegacyWaveformHitInPlace(
  db: SqliteDatabase,
  table: string,
  keys: WaveformCachePathKeys,
  hitListRoot: string,
  hitFilePath: string
): boolean {
  if (!keys.isRelativeKey) return false
  const sameRoot = normalizeRoot(hitListRoot) === normalizeRoot(keys.listRootKey)
  if (!sameRoot) return false
  const del = db.prepare(`DELETE FROM ${table} WHERE list_root = ? AND file_path = ?`)
  const update = db.prepare(
    `UPDATE ${table} SET list_root = ?, file_path = ? WHERE list_root = ? AND file_path = ?`
  )
  del.run(keys.listRootKey, keys.fileKey)
  update.run(keys.listRootKey, keys.fileKey, hitListRoot, hitFilePath)
  return true
}
