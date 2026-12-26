import fs from 'node:fs/promises'
import { statSync } from 'node:fs'
import path from 'node:path'
import type { ISongInfo } from '../../types/globals'
import type { CueTarget } from '../../shared/cueBatch'
import { cuePair, sameCues, type CuePair } from '../../shared/cueOwnership'
import * as cache from '../libraryCacheDb'
import { getLibraryDb } from '../libraryDb'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import { findSongListRoot } from './cacheMaintenance'
import { getSetItemCues, saveSetItemCues } from './setItemCues'
import { mergeSetSongGridAnalysis } from './setSongGridAnalysis'
import { preserveBestAvailableSongStructure } from './songStructureCachePolicy'
import {
  combineCurrentSetSongCache,
  readSetSongCacheCandidates,
  setSongCacheLookupKey,
  pickCurrentSetSongCache
} from './setListCachedSongScan'
import { buildLiteSongInfo } from './songInfoLite'
import { readTrackedCues, cueSignature } from '../setLibrarySync/trackedCues'
import { emitSongHotCuesUpdated } from './songHotCueEvents'
import { emitSongMemoryCuesUpdated } from './songMemoryCueEvents'
import {
  listMixtapeItemsByFilePath,
  upsertMixtapeItemHotCuesByFilePath,
  upsertMixtapeItemMemoryCuesByFilePath
} from '../mixtapeDb'

// The normal deck reader also consults linked mixtapes. Do this once for both
// lanes and refuse to overwrite a conflicting copy during unattended batches.
function readLinkedCues(filePath: string, cached?: ISongInfo | null) {
  const tracked = readTrackedCues(filePath)
  const pair = cuePair({
    hotCues: tracked?.hotCues ?? cached?.hotCues,
    memoryCues: tracked?.memoryCues ?? cached?.memoryCues
  })
  for (const item of listMixtapeItemsByFilePath(filePath)) {
    if (!item.infoJson) continue
    const linked = cuePair(JSON.parse(item.infoJson))
    for (const kind of ['hotCues', 'memoryCues'] as const) {
      if (
        linked[kind].length &&
        (pair[kind].length || tracked?.[kind]) &&
        JSON.stringify(linked[kind]) !== JSON.stringify(pair[kind])
      ) {
        throw new Error('Conflicting linked cues')
      }
    }
    if (!pair.hotCues.length) pair.hotCues = linked.hotCues
    if (!pair.memoryCues.length) pair.memoryCues = linked.memoryCues
  }
  return pair
}

export type CueDatabase = NonNullable<ReturnType<typeof getLibraryDb>>
export function currentCueDb() {
  const db = getLibraryDb()
  if (!db) throw new Error('No active library')
  return db
}

export function cueTarget(value: CueTarget): CueTarget {
  if (
    !value ||
    typeof value.filePath !== 'string' ||
    !path.isAbsolute(value.filePath) ||
    (value.setItemId !== undefined &&
      (typeof value.setItemId !== 'string' || !value.setItemId.trim()))
  ) {
    throw new Error('Invalid cue target')
  }
  return { filePath: value.filePath, ...(value.setItemId ? { setItemId: value.setItemId } : {}) }
}

export async function readCueTrack(db: CueDatabase, target: CueTarget) {
  const { filePath, setItemId } = target
  const stat = await fs.stat(filePath)
  if (!stat.isFile()) throw new Error('Not a file')
  const root = await findSongListRoot(path.dirname(filePath))
  const external = root ? null : cache.resolveExternalAnalysisContext(filePath)
  let info: ISongInfo | undefined
  let before: CuePair
  if (setItemId) {
    const candidates =
      readSetSongCacheCandidates([filePath], true).get(setSongCacheLookupKey(filePath)) ?? []
    // Read the SET candidates directly. The regular playlist loader can persist
    // a cross-playlist merge before the individual candidates are verified.
    const picked = pickCurrentSetSongCache(candidates, stat, root || '') ?? {
      listRoot: root || '',
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      info: buildLiteSongInfo(filePath),
      analysisOnly: true
    }
    info = combineCurrentSetSongCache(picked, candidates, stat, (target, source) => {
      const merged = mergeSetSongGridAnalysis(target, source)
      preserveBestAvailableSongStructure(merged, source)
      return merged
    })
    before = cuePair(getSetItemCues(setItemId, filePath))
  } else {
    if (!root && external?.sourceKind !== 'external-playback' && external?.sourceKind !== 'icloud')
      throw new Error('Unsupported cue destination')
    // Passing stat to the external cache evicts stale entries. A preview can
    // reject a stale source but must leave the stored analysis untouched.
    const entry = root
      ? await cache.loadSongCacheEntry(root, filePath, { readOnly: true })
      : await cache.loadExternalAnalysisCacheEntry(external)
    if (entry === undefined) throw new Error('Cannot read cue source')
    if (entry && (entry.size !== stat.size || Math.abs(entry.mtimeMs - stat.mtimeMs) >= 1))
      throw new Error('Stale audio data')
    info = entry?.info
    before = readLinkedCues(filePath, info)
  }
  if (db !== currentCueDb()) throw new Error('Library changed')
  const song: ISongInfo = { ...(info ?? buildLiteSongInfo(filePath)), ...target, ...before }
  return { db, target, stat, root, external, song, before }
}

export type CueTrack = Awaited<ReturnType<typeof readCueTrack>>

// Save both types together. The journal callback participates in the same synchronous
// SQLite transaction as the write, including when a batch stops halfway through.
export async function saveCueTrack(track: CueTrack, next: CuePair, journal?: () => void) {
  const { target, root, external, stat, db, before } = track
  const { filePath, setItemId } = target
  const canWrite = () => {
    assertLibraryMergeMutationAllowed()
    return getLibraryDb() === db && cueSignature(statSync(filePath)) === cueSignature(stat)
  }
  const hotChanged = JSON.stringify(next.hotCues) !== JSON.stringify(before.hotCues)
  const memoryChanged = JSON.stringify(next.memoryCues) !== JSON.stringify(before.memoryCues)
  if (!canWrite() || !(hotChanged || memoryChanged)) return false
  if (setItemId) {
    const commit = db.transaction(() => {
      const latest = getSetItemCues(setItemId, filePath)
      if (!sameCues(cuePair(latest), before)) return false
      saveSetItemCues(setItemId, {
        ...latest,
        ...next,
        setSyncHotCueEdit: hotChanged
          ? (latest.setSyncHotCueEdit ?? 'slots')
          : latest.setSyncHotCueEdit
      })
      journal?.()
      return true
    })
    if (!commit()) return false
  } else {
    const options = {
      decide: (latest: { info: ISongInfo | null; size: number | null; mtimeMs: number | null }) => {
        if (
          !canWrite() ||
          (latest.info &&
            (latest.size !== stat.size || Math.abs(Number(latest.mtimeMs) - stat.mtimeMs) >= 1)) ||
          !sameCues(readLinkedCues(filePath, latest.info), before)
        )
          return { info: null, reason: 'stale' }
        journal?.()
        return { info: { ...(latest.info ?? buildLiteSongInfo(filePath)), ...next } }
      }
    }
    const args = { size: stat.size, mtimeMs: stat.mtimeMs, info: { ...track.song, ...next } }
    const ok = root
      ? await cache.upsertSongCacheEntry(root, filePath, args, undefined, options)
      : await cache.upsertExternalAnalysisCacheEntry(external, stat, args.info, options)
    if (!ok) throw new Error('Cue write rejected')
    if (hotChanged) upsertMixtapeItemHotCuesByFilePath([{ filePath, hotCues: next.hotCues }])
    if (memoryChanged)
      upsertMixtapeItemMemoryCuesByFilePath([{ filePath, memoryCues: next.memoryCues }])
  }
  if (hotChanged) emitSongHotCuesUpdated({ ...target, hotCues: next.hotCues })
  if (memoryChanged) emitSongMemoryCuesUpdated({ ...target, memoryCues: next.memoryCues })
  return true
}
