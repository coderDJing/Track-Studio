import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { parseFile } from 'music-metadata'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import type { PreparedMashupTrack } from '../../shared/mixtapeMashupTrack'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { getMixtapeProjectStemConfig } from '../mixtapeDb'
import store from '../store'
import { computeLibraryStemSourceSignature } from './libraryStemAssetStorage'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import { runProcess } from './mixtapeStemSeparationShared'
import { prepareMashupTrackStems } from './mashupTrackStems'
import { loadSharedSongGridDefinition, persistSharedSongGridDefinition } from './sharedSongGrid'

type Request = {
  playlistId: string
  filePath: string
  start: number
  gridBpm: number
  firstDownbeatSec?: number
}
const active = new Map<string, Promise<PreparedMashupTrack>>()
async function isFile(p: string) {
  try {
    return (await stat(p)).isFile()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return false
  }
}

// Keep this occurrence's bar zero independent of the library file's cue/grid.
// Pitch and tempo stay editable on the native row; the PCM only removes the unused lead-in.
export async function prepareMashupTrack(req: Request) {
  assertLibraryMergeMutationAllowed()
  const grid = createSongBeatGridMapV2FromFixedGrid({
    bpm: req.gridBpm,
    firstBeatMs: (req.firstDownbeatSec ?? 0) * 1000,
    downbeatBeatOffset: 0,
    source: 'manual'
  })
  if (
    !grid ||
    !store.databaseDir ||
    !isAbsolute(req.filePath) ||
    !Number.isFinite(req.start) ||
    (req.firstDownbeatSec !== undefined &&
      (!Number.isFinite(req.firstDownbeatSec) || req.firstDownbeatSec < 0)) ||
    req.start < 0
  )
    throw Error('MIXTAPE_INVALID_MATCH')
  const signature = await computeLibraryStemSourceSignature(req.filePath)
  if (!signature) throw Error('MIXTAPE_MATCH_FILE_CHANGED')
  const dir = join(store.databaseDir, 'mixtape-assets')
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        signature,
        req.start,
        req.gridBpm,
        ...(req.firstDownbeatSec ? [req.firstDownbeatSec] : [])
      ])
    )
    .digest('hex')
  const filePath = join(dir, 'track-' + digest + '.wav')
  const config = getMixtapeProjectStemConfig(req.playlistId)
  const key = JSON.stringify([filePath, req.filePath, config.mixMode, config.stemProfile])
  const prior = active.get(key)
  if (prior) return prior
  const job = (async (): Promise<PreparedMashupTrack> => {
    await mkdir(dir, { recursive: true })
    if (!(await isFile(filePath))) {
      const temp = join(dir, randomUUID() + '.wav')
      try {
        await runProcess(resolveBundledFfmpegPath(), [
          '-v',
          'error',
          '-protocol_whitelist',
          'file,pipe',
          '-ss',
          String(req.start),
          '-i',
          req.filePath,
          '-map',
          '0:a:0',
          '-vn',
          '-ac',
          '2',
          '-c:a',
          'pcm_f32le',
          temp
        ])
        if (signature !== (await computeLibraryStemSourceSignature(req.filePath)))
          throw Error('MIXTAPE_MATCH_FILE_CHANGED')
        if (!(await isFile(filePath))) await rename(temp, filePath)
      } finally {
        await rm(temp, { force: true })
      }
    }
    const durationSec = (await parseFile(filePath, { duration: true, skipCovers: true })).format
      .duration
    if (!durationSec || !Number.isFinite(durationSec)) throw Error('MIXTAPE_INVALID_MATCH')
    assertLibraryMergeMutationAllowed()
    const canonical =
      (await loadSharedSongGridDefinition(filePath)) ??
      (await persistSharedSongGridDefinition({ filePath, beatGridMap: grid, timeBasisOffsetMs: 0 }))
    if (!canonical?.beatGridMap) throw Error('MIXTAPE_MATCH_GRID_UNAVAILABLE')
    const prepared: PreparedMashupTrack = {
      filePath,
      sourcePath: req.filePath,
      gridBpm: req.gridBpm,
      durationSec,
      beatGridMap: canonical.beatGridMap
    }
    if (config.mixMode === 'stem')
      prepared.stems = await prepareMashupTrackStems(filePath, config.stemProfile)
    return prepared
  })()
  active.set(key, job)
  try {
    return await job
  } finally {
    active.delete(key)
  }
}
