import fs from 'node:fs/promises'
import path from 'node:path'
import { mainFilePathKey } from '../filePathComparison'
import * as LibraryCacheDb from '../libraryCacheDb'
import { upsertMixtapeItemTrackAttributesByFilePath } from '../mixtapeDb'
import { findSetItemsByFilePaths, updateSetItemAnalysisSnapshot } from '../setListDb'
import {
  isValidTrackColorId,
  isValidTrackRating,
  toOptionalTrackColorId,
  toOptionalTrackRating
} from '../../shared/trackAttributes'
import type { ISongInfo } from '../../types/globals'
import { findSongListRoot } from './cacheMaintenance'
import { applyLiteDefaults, buildLiteSongInfo } from './songInfoLite'
import {
  emitSongTrackAttributesUpdated,
  type SongTrackAttributeUpdateItem
} from './songTrackAttributeEvents'

export type SharedTrackAttributePatch = {
  filePath: string
  rating?: number
  colorId?: number
}

const attributeWriteLocks = new Map<string, Promise<unknown>>()

const withSerialAttributeWrite = <T>(filePath: string, task: () => Promise<T>): Promise<T> => {
  const key = mainFilePathKey(filePath)
  const previous = attributeWriteLocks.get(key) || Promise.resolve()
  const pending = previous.then(task, task)
  attributeWriteLocks.set(key, pending)
  void pending
    .finally(() => {
      if (attributeWriteLocks.get(key) === pending) {
        attributeWriteLocks.delete(key)
      }
    })
    .catch(() => undefined)
  return pending
}

const applyAttributePatchToSongInfo = (
  target: Partial<ISongInfo>,
  patch: SharedTrackAttributePatch
) => {
  if (patch.rating !== undefined && isValidTrackRating(patch.rating)) {
    const nextRating = toOptionalTrackRating(patch.rating)
    if (nextRating !== undefined) {
      target.rating = nextRating
    } else {
      delete target.rating
    }
  }
  if (patch.colorId !== undefined && isValidTrackColorId(patch.colorId)) {
    const nextColorId = toOptionalTrackColorId(patch.colorId)
    if (nextColorId !== undefined) {
      target.colorId = nextColorId
    } else {
      delete target.colorId
    }
    delete target.colorName
  }
}

const updateSetSnapshotsForPatches = (patches: readonly SharedTrackAttributePatch[]) => {
  const patchByKey = new Map<string, SharedTrackAttributePatch>()
  const rawPaths: string[] = []
  for (const patch of patches) {
    patchByKey.set(mainFilePathKey(patch.filePath), patch)
    rawPaths.push(patch.filePath)
  }
  if (!rawPaths.length) return
  const setItems = findSetItemsByFilePaths(rawPaths)
  for (const item of setItems) {
    const patch = patchByKey.get(mainFilePathKey(item.filePath))
    if (!patch) continue
    let snapshot: Record<string, unknown> = {}
    if (typeof item.analysisJson === 'string' && item.analysisJson.trim()) {
      try {
        const parsed = JSON.parse(item.analysisJson) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          snapshot = { ...(parsed as Record<string, unknown>) }
        }
      } catch {}
    }
    if (patch.rating !== undefined && isValidTrackRating(patch.rating)) {
      const nextRating = toOptionalTrackRating(patch.rating)
      if (nextRating !== undefined) snapshot.rating = nextRating
      else delete snapshot.rating
    }
    if (patch.colorId !== undefined && isValidTrackColorId(patch.colorId)) {
      const nextColorId = toOptionalTrackColorId(patch.colorId)
      if (nextColorId !== undefined) snapshot.colorId = nextColorId
      else delete snapshot.colorId
      delete snapshot.colorName
    }
    updateSetItemAnalysisSnapshot(item.id, Object.keys(snapshot).length > 0 ? snapshot : null)
  }
}

export async function persistSharedSongTrackAttributesBatch(
  entries: readonly SharedTrackAttributePatch[]
): Promise<SongTrackAttributeUpdateItem[]> {
  const deduplicated = new Map<string, SharedTrackAttributePatch>()
  for (const raw of entries) {
    const filePath = typeof raw?.filePath === 'string' ? raw.filePath.trim() : ''
    if (!filePath) continue
    const hasRating = raw.rating !== undefined && isValidTrackRating(raw.rating)
    const hasColor = raw.colorId !== undefined && isValidTrackColorId(raw.colorId)
    if (!hasRating && !hasColor) continue
    const key = mainFilePathKey(filePath)
    const prev = deduplicated.get(key)
    deduplicated.set(key, {
      filePath,
      ...(prev?.rating !== undefined ? { rating: prev.rating } : {}),
      ...(prev?.colorId !== undefined ? { colorId: prev.colorId } : {}),
      ...(hasRating ? { rating: raw.rating } : {}),
      ...(hasColor ? { colorId: raw.colorId } : {})
    })
  }

  const patches = [...deduplicated.values()]
  if (!patches.length) return []

  const committed: SongTrackAttributeUpdateItem[] = []

  for (const patch of patches) {
    const item = await withSerialAttributeWrite(patch.filePath, async () => {
      let stat: { size: number; mtimeMs: number } | null = null
      try {
        const fsStat = await fs.stat(patch.filePath)
        stat = { size: fsStat.size, mtimeMs: fsStat.mtimeMs }
      } catch {}

      const songListRoot = await findSongListRoot(path.dirname(patch.filePath))
      if (songListRoot && stat) {
        const existing = await LibraryCacheDb.loadSongCacheEntry(songListRoot, patch.filePath)
        const nextInfo = applyLiteDefaults(
          existing?.info ? { ...existing.info } : buildLiteSongInfo(patch.filePath),
          patch.filePath
        )
        applyAttributePatchToSongInfo(nextInfo, patch)
        if (existing?.info?.analysisOnly === false) {
          nextInfo.analysisOnly = false
        } else if (!existing?.info && nextInfo.analysisOnly === undefined) {
          nextInfo.analysisOnly = true
        }
        await LibraryCacheDb.upsertSongCacheEntry(songListRoot, patch.filePath, {
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          info: nextInfo
        })
      } else if (stat) {
        const externalContext = LibraryCacheDb.resolveExternalAnalysisContext(patch.filePath)
        if (externalContext) {
          const existing = await LibraryCacheDb.loadExternalAnalysisCacheEntry(
            externalContext,
            stat
          )
          const nextInfo = applyLiteDefaults(
            existing?.info ? { ...existing.info } : buildLiteSongInfo(patch.filePath),
            patch.filePath
          )
          applyAttributePatchToSongInfo(nextInfo, patch)
          nextInfo.analysisOnly = true
          await LibraryCacheDb.upsertExternalAnalysisCacheEntry(externalContext, stat, nextInfo)
        }
      }

      return {
        filePath: patch.filePath,
        ...(patch.rating !== undefined ? { rating: patch.rating } : {}),
        ...(patch.colorId !== undefined ? { colorId: patch.colorId, colorName: '' } : {})
      } satisfies SongTrackAttributeUpdateItem
    })
    committed.push(item)
  }

  upsertMixtapeItemTrackAttributesByFilePath(patches)
  updateSetSnapshotsForPatches(patches)
  emitSongTrackAttributesUpdated(committed)
  return committed
}
