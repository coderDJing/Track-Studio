import { statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'

export type AudioLoudnessCacheEntry = {
  filePath: string
  size: number
  mtimeMs: number
  integratedLufs: number
  peakDb: number
  durationSec?: number
}

type MemoryEntry = {
  signature: string
  value: Promise<AudioLoudnessCacheEntry | null>
}

const memory = new Map<string, MemoryEntry>()
const MAX_MEMORY = 1024

const signatureOf = (size: number, mtimeMs: number) => `${size}:${Math.round(mtimeMs)}`

export const isLoudnessCacheFresh = (
  entry: Pick<AudioLoudnessCacheEntry, 'size' | 'mtimeMs'>,
  size: number,
  mtimeMs: number
) => entry.size === size && Math.abs(entry.mtimeMs - mtimeMs) <= 1

export async function readFileLoudnessIdentity(filePath: string) {
  const file = await stat(filePath)
  if (!file.isFile()) throw new Error('AUDIO_LOUDNESS_INVALID_FILE')
  return { size: file.size, mtimeMs: file.mtimeMs }
}

export function loadLoudnessCache(filePath: string): AudioLoudnessCacheEntry | null {
  const db = getLibraryDb()
  if (!db) return null
  const key = mainFilePathKey(filePath)
  const row = db
    .prepare<{
      file_path: string
      size: number
      mtime_ms: number
      integrated_lufs: number
      peak_db: number
    }>(
      `SELECT file_path, size, mtime_ms, integrated_lufs, peak_db
         FROM audio_loudness_cache
        WHERE file_path_key = ?`
    )
    .get(key)
  if (!row) return null
  return {
    filePath: row.file_path,
    size: Number(row.size),
    mtimeMs: Number(row.mtime_ms),
    integratedLufs: Number(row.integrated_lufs),
    peakDb: Number(row.peak_db)
  }
}

export function writeLoudnessCache(entry: AudioLoudnessCacheEntry): void {
  const db = getLibraryDb()
  if (!db) return
  if (
    !Number.isFinite(entry.size) ||
    !Number.isFinite(entry.mtimeMs) ||
    !Number.isFinite(entry.integratedLufs) ||
    !Number.isFinite(entry.peakDb)
  ) {
    return
  }
  db.prepare(
    `INSERT INTO audio_loudness_cache
       (file_path_key, file_path, size, mtime_ms, integrated_lufs, peak_db, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(file_path_key) DO UPDATE SET
       file_path = excluded.file_path,
       size = excluded.size,
       mtime_ms = excluded.mtime_ms,
       integrated_lufs = excluded.integrated_lufs,
       peak_db = excluded.peak_db,
       updated_at_ms = excluded.updated_at_ms`
  ).run(
    mainFilePathKey(entry.filePath),
    entry.filePath,
    entry.size,
    entry.mtimeMs,
    entry.integratedLufs,
    entry.peakDb,
    Date.now()
  )
}

export async function lookupFreshLoudnessCache(filePath: string) {
  const identity = await readFileLoudnessIdentity(filePath)
  const cached = loadLoudnessCache(filePath)
  if (!cached || !isLoudnessCacheFresh(cached, identity.size, identity.mtimeMs)) {
    return null
  }
  return { ...cached, filePath, size: identity.size, mtimeMs: identity.mtimeMs }
}

export function lookupFreshLoudnessCacheSync(filePath: string): AudioLoudnessCacheEntry | null {
  const cached = loadLoudnessCache(filePath)
  if (!cached) return null
  const file = statSync(filePath)
  if (!file.isFile() || !isLoudnessCacheFresh(cached, file.size, file.mtimeMs)) {
    return null
  }
  return { ...cached, filePath, size: file.size, mtimeMs: file.mtimeMs }
}

type NativeLoudness = {
  measureAudioLoudness?: (
    filePath: string
  ) => Promise<
    { integratedLufs?: number; peakDb?: number; durationSec?: number } | null | undefined
  >
  measureMixtapeLoudness?: (filePath: string) => Promise<number | null | undefined>
}

async function measureNative(filePath: string): Promise<AudioLoudnessCacheEntry | null> {
  const identity = await readFileLoudnessIdentity(filePath)
  const native = require('rust_package') as NativeLoudness
  if (typeof native.measureAudioLoudness === 'function') {
    const result = await native.measureAudioLoudness(filePath)
    const integrated = Number(result?.integratedLufs)
    const peak = Number(result?.peakDb)
    if (!Number.isFinite(integrated) || !Number.isFinite(peak)) return null
    const durationSec = Number(result?.durationSec)
    return {
      filePath,
      size: identity.size,
      mtimeMs: identity.mtimeMs,
      integratedLufs: integrated,
      peakDb: peak,
      durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined
    }
  }
  if (typeof native.measureMixtapeLoudness !== 'function') return null
  const lufs = await native.measureMixtapeLoudness(filePath)
  if (typeof lufs !== 'number' || !Number.isFinite(lufs)) return null
  return {
    filePath,
    size: identity.size,
    mtimeMs: identity.mtimeMs,
    integratedLufs: lufs,
    peakDb: -1
  }
}

/** Measure with SQLite + memory cache. Failed/null results are not persisted. */
export async function measureCachedAudioLoudness(
  filePath: string
): Promise<AudioLoudnessCacheEntry | null> {
  const key = mainFilePathKey(filePath)
  const identity = await readFileLoudnessIdentity(filePath)
  const signature = signatureOf(identity.size, identity.mtimeMs)
  const existing = memory.get(key)
  if (existing?.signature === signature) return existing.value

  const persisted = loadLoudnessCache(filePath)
  if (persisted && isLoudnessCacheFresh(persisted, identity.size, identity.mtimeMs)) {
    const hit = Promise.resolve({
      ...persisted,
      filePath,
      size: identity.size,
      mtimeMs: identity.mtimeMs
    })
    memory.set(key, { signature, value: hit })
    return hit
  }

  const value = (async () => {
    const measured = await measureNative(filePath)
    const latest = await readFileLoudnessIdentity(filePath)
    if (signatureOf(latest.size, latest.mtimeMs) !== signature) {
      throw new Error('AUDIO_LOUDNESS_FILE_CHANGED')
    }
    if (!measured) return null
    writeLoudnessCache(measured)
    return measured
  })()

  memory.set(key, { signature, value })
  try {
    return await value
  } catch (error) {
    if (memory.get(key)?.value === value) memory.delete(key)
    throw error
  } finally {
    if (memory.size > MAX_MEMORY) {
      const first = memory.keys().next().value
      if (first !== undefined) memory.delete(first)
    }
  }
}
