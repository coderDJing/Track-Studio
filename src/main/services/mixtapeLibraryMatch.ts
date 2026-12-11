import { mainFilePathKey } from '../filePathComparison'
import type { PhraseAsset } from './mixtapeLibraryPhraseIndex'
import { indexPlacementFit, type LibraryPhraseIndex } from './mixtapeIndexedPlacement'
import { barGrid, matchPlacements } from './mixtapeMatchPlacements'
import {
  sectionPhraseRoles,
  nearbyPhraseRoles,
  type PhraseRoles
} from '../../shared/mixtapePhraseRoles'
import { getLibraryDb } from '../libraryDb'
import { findSongListRoot } from './cacheMaintenance'
import {
  loadSongCacheEntry,
  loadExternalAnalysisCacheEntryByFilePath,
  resolveCacheFilePath
} from '../libraryCacheDb'
import { normalizeSongHotCues } from '../../shared/hotCues'
import {
  backingKeyShift,
  type LibraryMatchRequest,
  readyMatchStems,
  usableMatchPhrase,
  matchPlaybackSpeed,
  vocalFrameSec,
  type LibraryMatchProgress,
  type LibraryMatch
} from '../../shared/mixtapeLibraryMatch'
import {
  hasUsableSongStructureAnalysis,
  normalizeSongStructureAnalysis
} from '../../shared/songStructure'
import { projectSongBeatGridMapV2ToFixedGrid } from '../../shared/songBeatGridMapV2'
import { basename, dirname } from 'node:path'

type Row = { id: number; list_root: string; file_path: string; info_json: string }
async function songEntry(filePath: string) {
  const root = await findSongListRoot(dirname(filePath))
  return root
    ? await loadSongCacheEntry(root, filePath)
    : await loadExternalAnalysisCacheEntryByFilePath(filePath)
}
type StructureInfo = NonNullable<Parameters<typeof hasUsableSongStructureAnalysis>[0]> & {
  downbeatBeatOffset?: unknown
}
function matchingStructure(info: StructureInfo | undefined) {
  if (!info?.songStructure) return undefined
  const projection = projectSongBeatGridMapV2ToFixedGrid(info.beatGridMap)
  const usable = hasUsableSongStructureAnalysis({
    timeBasisOffsetMs: info.timeBasisOffsetMs,
    songStructure: info.songStructure,
    beatGridMap: info.beatGridMap,
    bpm: projection?.bpm ?? info.bpm,
    firstBeatMs: projection?.firstBeatMs ?? info.firstBeatMs ?? 0,
    barBeatOffset:
      projection?.downbeatBeatOffset ?? info.downbeatBeatOffset ?? info.barBeatOffset ?? 0
  })
  return usable ? normalizeSongStructureAnalysis(info.songStructure) : undefined
}
export async function libraryStructure(filePath: string) {
  const entry = await songEntry(filePath)
  return (
    matchingStructure(entry?.info)?.sections.map(({ kind, startSec, endSec }) => ({
      kind,
      startSec,
      endSec
    })) ?? []
  )
}
async function matchSourceRoles(input: LibraryMatchRequest) {
  let sourceRoles: PhraseRoles = {}
  const position = input.sourcePosition
  if (position && Number.isFinite(position.sec) && Number.isFinite(position.radius)) {
    sourceRoles = position.roles ?? {}
    if (!(input.role === 'vocal' ? sourceRoles.backing : sourceRoles.vocal)) {
      const entry = await songEntry(position.filePath)
      const cached = nearbyPhraseRoles(
        position.hasTrackCues ? [] : normalizeSongHotCues(entry?.info?.hotCues),
        position.sec,
        position.radius
      )
      const section = matchingStructure(entry?.info)?.sections.find(
        (s) => s.startSec <= position.sec && position.sec < s.endSec
      )
      const roles = section && sectionPhraseRoles(section.kind)
      sourceRoles = {
        vocal: sourceRoles.vocal ?? cached.vocal ?? roles?.vocal,
        backing: sourceRoles.backing ?? cached.backing ?? roles?.backing
      }
    }
  }
  return sourceRoles
}
export async function findLibraryBackings(
  input: LibraryMatchRequest,
  signal?: AbortSignal,
  progress?: (event: LibraryMatchProgress) => void
) {
  const db = getLibraryDb()
  if (!db || !(input?.bpm > 0) || !(input.duration > 0) || !Number.isFinite(input.duration))
    return []
  if (input.phrase && !usableMatchPhrase(input.phrase, input.duration))
    throw Error('MIXTAPE_INVALID_PITCH_SEARCH')
  let vocalKey = input.key
  if (!vocalKey && input.filePath) {
    const entry = await songEntry(input.filePath)
    vocalKey = entry?.info?.key || ''
  }
  if (
    input.alternatives &&
    (!Array.isArray(input.alternatives) || input.alternatives.length > 5 || input.scanVocalEntry)
  )
    throw Error('MIXTAPE_INVALID_SOURCE_PHRASES')
  const sources = await Promise.all(
    [
      input,
      ...(input.alternatives ?? []).map((option) => ({
        ...input,
        bpm: option.bpm,
        duration: option.duration,
        phrase: option.phrase,
        sourcePosition: option.sourcePosition
      }))
    ].map(async (query) => {
      if (
        !(
          query.bpm > 0 &&
          Number.isFinite(query.bpm) &&
          query.duration > 0 &&
          query.duration <= 180
        ) ||
        (query.phrase && !usableMatchPhrase(query.phrase, query.duration))
      )
        throw Error('MIXTAPE_INVALID_SOURCE_PHRASES')
      return { query, roles: await matchSourceRoles(query) }
    })
  )
  const position = input.sourcePosition
  const results: (LibraryMatch & { score: number })[] = []
  const seen = new Set<string>()
  function shortlist() {
    results.sort(
      (a, b) =>
        a.score - b.score ||
        (b.placementFit ?? 1) - (a.placementFit ?? 1) ||
        a.title.localeCompare(b.title)
    )
    results.length = Math.min(20, results.length)
  }
  const candidates = input.target ? [input.target] : input.candidates
  const registered = new Map<string, { file: string; assets: PhraseAsset[] }>()
  const catalog =
    sources.some((s) => s.query.phrase) && !input.scanVocalEntry
      ? await import('./mixtapeLibraryPhraseIndex')
      : undefined
  const saved = await catalog?.savedPhraseIndexNames()
  if (catalog) {
    const rows = db
      .prepare<{
        file_path: string
        source_signature: string
        vocal_path: string
        inst_path: string
        bass_path: string
        drums_path: string
      }>(
        `
      SELECT file_path,source_signature,vocal_path,inst_path,bass_path,drums_path FROM library_stem_assets
      WHERE status='ready' AND stem_mode='4stems' ORDER BY updated_at_ms DESC`
      )
      .all()
    for (const row of rows) {
      if (
        !row.vocal_path ||
        !row.inst_path ||
        !row.bass_path ||
        !row.drums_path ||
        !row.source_signature
      )
        continue
      const key = mainFilePathKey(row.file_path)
      const entry = registered.get(key) ?? { file: row.file_path, assets: [] }
      entry.assets.push({
        signature: row.source_signature,
        stems: {
          vocal: row.vocal_path,
          inst: row.inst_path,
          bass: row.bass_path,
          drums: row.drums_path
        }
      })
      registered.set(key, entry)
    }
  }
  let count = 0
  async function consider(
    filePath: string,
    info: Record<string, unknown>,
    projectStems?: LibraryMatch['stems']
  ) {
    const key = mainFilePathKey(filePath)
    const hasSaved = catalog && saved?.delete(catalog.phraseIndexName(filePath))
    if (
      !key ||
      seen.has(key) ||
      (!input.target &&
        (key === mainFilePathKey(input.filePath) || key === mainFilePathKey(position?.filePath)))
    )
      return
    seen.add(key)
    let frames: Parameters<typeof matchPlacements>[0]['vocalFrames']
    let stems: LibraryMatch['stems']
    let index: LibraryPhraseIndex | undefined
    const timing = songTiming(info)
    if (input.target && input.scanVocalEntry) {
      const { songVocalFrames, vocalFrameSec } = await import('./mixtapeVocalEntries')
      const measurement = await songVocalFrames(filePath, info, signal)
      frames = { levels: measurement.levels, step: vocalFrameSec }
      stems = measurement.stems
    } else if (catalog) {
      const assets = projectStems
        ? [{ stems: projectStems }, ...(registered.get(key)?.assets ?? [])]
        : registered.get(key)?.assets
      if (
        (hasSaved || assets?.length) &&
        barGrid(timing.grid).segments.some((s) =>
          sources.some(({ query }) => matchPlaybackSpeed(query.bpm, s.bpm, 0, query.limits))
        )
      ) {
        if (input.requestId)
          progress?.({
            requestId: input.requestId,
            count: ++count,
            title: String(info.title || basename(filePath))
          })
        for (const asset of assets?.length ? assets : [undefined]) {
          signal?.throwIfAborted()
          try {
            index = await catalog.loadLibraryPhraseIndex(filePath, asset, timing.grid, signal)
          } catch (error) {
            signal?.throwIfAborted()
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
              const { log } = await import('../log')
              log.error('[mixtape] Library phrase analysis failed', { filePath, error })
            }
          }
          if (index) {
            stems = asset?.stems
            break
          }
        }
      }
    }
    const matches = sources
      .flatMap(({ query, roles }, sourceChoice) => {
        const row = matchSong(filePath, info, query, vocalKey, roles, timing, frames, index)
        if (!row) return []
        if (catalog || stems) row.stems = stems
        if (sources.length > 1)
          for (const point of row.placements) point.sourceChoice = sourceChoice
        return [{ ...row, sourceChoice }]
      })
      .sort((a, b) => a.score - b.score)
    const best = matches[0]
    if (best) results.push({ ...best, placements: matches.flatMap((row) => row.placements) })
  }
  if (candidates) {
    for (const { filePath, info } of candidates) {
      if (signal?.aborted) return []
      const entry = await songEntry(filePath)
      await consider(filePath, { ...entry?.info, ...info }, readyMatchStems(info))
      if (results.length >= 300) shortlist()
    }
    shortlist()
    return results
  }
  const read = db.prepare<Row>(
    'SELECT rowid AS id,list_root,file_path,info_json FROM song_cache WHERE rowid > ? ORDER BY rowid LIMIT 300'
  )
  let cursor = 0
  while (!signal?.aborted) {
    const rows = read.all(cursor)
    if (!rows.length) break
    for (const row of rows) {
      cursor = row.id
      let info: Record<string, unknown>
      try {
        info = JSON.parse(row.info_json)
      } catch {
        continue
      }
      if (!info || typeof info !== 'object') continue
      const filePath = resolveCacheFilePath(row.list_root, row.file_path)
      if (filePath) await consider(filePath, info)
      if (signal?.aborted) return []
    }
    shortlist()
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  for (const [key, { file }] of registered) {
    if (signal?.aborted) return []
    if (seen.has(key)) continue
    const entry = await songEntry(file)
    if (entry?.info) await consider(file, { ...entry.info })
    if (results.length >= 300) shortlist()
  }
  // External library files can outlive the session's separated audio. Only look up
  // saved entries that the current library and stem registration did not already visit.
  if (catalog && saved)
    for (const name of saved) {
      signal?.throwIfAborted()
      const file = await catalog.savedPhraseFile(name)
      if (!file || seen.has(mainFilePathKey(file))) continue
      const entry = await songEntry(file)
      if (entry?.info) await consider(file, { ...entry.info })
      if (results.length >= 300) shortlist()
    }
  shortlist()
  return results
}

function songTiming(info: Record<string, unknown>) {
  const grid = projectSongBeatGridMapV2ToFixedGrid(info.beatGridMap)
  const bpm = Number(grid?.bpm ?? info.bpm)
  const structure = matchingStructure(info)
  const seconds =
    Number(structure?.durationSec ?? info.durationSec) ||
    String(info.duration || '')
      .split(':')
      .reduce((t, n) => t * 60 + Number(n), 0)
  return {
    structure,
    grid: {
      grid: info.beatGridMap,
      bpm,
      firstBeatMs: Math.max(0, Number(grid?.firstBeatMs ?? info.firstBeatMs) || 0),
      offset: (((Number(grid?.downbeatBeatOffset ?? info.downbeatBeatOffset) || 0) % 4) + 4) % 4,
      seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0
    }
  }
}

function matchSong(
  filePath: string,
  info: Record<string, unknown>,
  input: LibraryMatchRequest,
  vocalKey: string,
  source: PhraseRoles,
  timing: ReturnType<typeof songTiming>,
  vocalFrames?: Parameters<typeof matchPlacements>[0]['vocalFrames'],
  index?: LibraryPhraseIndex
) {
  const key = String(info.key || ''),
    tagShift = backingKeyShift(vocalKey, key)
  const { structure, grid } = timing
  const { marked, placements } = matchPlacements({
    ...grid,
    seconds: index ? Math.min(grid.seconds || Infinity, index.seconds) : grid.seconds,
    indexed: !!index,
    projectBpm: input.bpm,
    duration: input.duration,
    shift: 0,
    limits: input.limits,
    cues: normalizeSongHotCues(info.hotCues),
    sections: structure?.sections ?? [],
    vocal: input.role === 'vocal',
    source,
    vocalFrames: index ? { levels: index.levels, step: vocalFrameSec } : vocalFrames,
    repeated:
      input.role !== 'vocal' && !source.vocal && input.sourcePosition?.repeatedVocal === true
  })
  if (index && input.phrase) {
    for (const point of placements)
      point.indexedFit = indexPlacementFit(
        index,
        input.phrase,
        point,
        input.duration,
        input.role === 'vocal',
        input.limits?.pitch ?? 2
      )
    placements.sort(
      (a, b) => (b.indexedFit ?? 0) - (a.indexedFit ?? 0) || b.placementFit - a.placementFit
    )
  }
  const best = placements[0]
  if (!best) return null
  return {
    filePath,
    stems: readyMatchStems(info),
    artist: typeof info.artist === 'string' ? info.artist : undefined,
    title: String(info.title || basename(filePath)),
    key,
    ...best,
    shift: 0,
    placements,
    score: input.phrase
      ? 1 -
        (best.indexedFit ??
          (0.55 - 0.025 * Math.min(4, Math.abs(tagShift ?? 4))) * best.placementFit) +
        Math.abs(Math.log2(best.speed)) * 0.8
      : 0.14 * Math.min(4, Math.abs(tagShift ?? 4)) +
        Math.abs(Math.log2(best.speed)) * 10 +
        (marked ? 0 : 0.25) +
        (1 - best.placementFit)
  }
}
