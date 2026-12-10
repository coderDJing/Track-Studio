import type { ISongHotCue, ISongMemoryCue } from '../../types/globals'
import { normalizeSongHotCues } from '../../shared/hotCues'
import { normalizeSongMemoryCues } from '../../shared/memoryCues'
import { loadSharedSongHotCueDefinition } from './sharedSongHotCues'
import { loadSharedSongMemoryCueDefinition } from './sharedSongMemoryCues'

export type SharedSongCueBundle = {
  hotCues: ISongHotCue[]
  memoryCues: ISongMemoryCue[]
}

export type SharedCueLoaderDeps = {
  loadHotCues?: (filePath: string) => Promise<{ hotCues: ISongHotCue[] } | null>
  loadMemoryCues?: (filePath: string) => Promise<{ memoryCues: ISongMemoryCue[] } | null>
}

const parseInfoJsonObject = (infoJson: unknown): Record<string, unknown> => {
  if (typeof infoJson !== 'string' || !infoJson.trim()) return {}
  try {
    const parsed = JSON.parse(infoJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {}
  return {}
}

export const mergeSharedCuesIntoMixtapeInfo = (
  info: Record<string, unknown> | null | undefined,
  sharedCues?: Partial<SharedSongCueBundle> | null
): { info: Record<string, unknown> | null | undefined; changed: boolean } => {
  if (!sharedCues) return { info, changed: false }
  const currentHotCues = normalizeSongHotCues(info?.hotCues)
  const currentMemoryCues = normalizeSongMemoryCues(info?.memoryCues)
  const sharedHotCues = normalizeSongHotCues(sharedCues.hotCues)
  const sharedMemoryCues = normalizeSongMemoryCues(sharedCues.memoryCues)
  const shouldSetHotCues = currentHotCues.length === 0 && sharedHotCues.length > 0
  const shouldSetMemoryCues = currentMemoryCues.length === 0 && sharedMemoryCues.length > 0
  if (!shouldSetHotCues && !shouldSetMemoryCues) {
    return { info, changed: false }
  }
  const nextInfo: Record<string, unknown> = info ? { ...info } : {}
  if (shouldSetHotCues) {
    nextInfo.hotCues = sharedHotCues
  }
  if (shouldSetMemoryCues) {
    nextInfo.memoryCues = sharedMemoryCues
  }
  return { info: nextInfo, changed: true }
}

export const loadSharedSongCueBundles = async (
  filePaths: string[],
  deps: SharedCueLoaderDeps = {}
): Promise<Map<string, SharedSongCueBundle>> => {
  const uniquePaths = Array.from(
    new Set(filePaths.map((item) => String(item || '').trim()).filter(Boolean))
  )
  const result = new Map<string, SharedSongCueBundle>()
  if (uniquePaths.length === 0) return result

  const loadHotCues = deps.loadHotCues ?? loadSharedSongHotCueDefinition
  const loadMemoryCues = deps.loadMemoryCues ?? loadSharedSongMemoryCueDefinition

  await Promise.all(
    uniquePaths.map(async (filePath) => {
      const [hotCueDef, memoryCueDef] = await Promise.all([
        loadHotCues(filePath).catch(() => null),
        loadMemoryCues(filePath).catch(() => null)
      ])
      const hotCues = normalizeSongHotCues(hotCueDef?.hotCues)
      const memoryCues = normalizeSongMemoryCues(memoryCueDef?.memoryCues)
      if (hotCues.length > 0 || memoryCues.length > 0) {
        result.set(filePath, { hotCues, memoryCues })
      }
    })
  )

  return result
}

export const attachSharedCuesToMixtapeListItems = async <
  T extends { filePath: string; infoJson?: string | null }
>(
  items: T[],
  deps: SharedCueLoaderDeps = {}
): Promise<T[]> => {
  if (!Array.isArray(items) || items.length === 0) return items

  const parsedEntries = items.map((item) => {
    const info = parseInfoJsonObject(item.infoJson)
    const needsHotCues = normalizeSongHotCues(info.hotCues).length === 0
    const needsMemoryCues = normalizeSongMemoryCues(info.memoryCues).length === 0
    return { item, info, needsCues: needsHotCues || needsMemoryCues }
  })

  const pathsToLoad = parsedEntries
    .filter((entry) => entry.needsCues)
    .map((entry) => entry.item.filePath)
  if (pathsToLoad.length === 0) return items

  const cueMap = await loadSharedSongCueBundles(pathsToLoad, deps)
  if (cueMap.size === 0) return items

  return parsedEntries.map(({ item, info, needsCues }) => {
    if (!needsCues) return item
    const sharedCues = cueMap.get(String(item.filePath || '').trim())
    const merged = mergeSharedCuesIntoMixtapeInfo(info, sharedCues)
    if (!merged.changed || !merged.info) return item
    return {
      ...item,
      infoJson: JSON.stringify(merged.info)
    }
  })
}

export const enrichMixtapeAppendItemsWithSharedCues = async <
  T extends { filePath: string; info?: Record<string, unknown> | null }
>(
  items: T[],
  deps: SharedCueLoaderDeps = {}
): Promise<void> => {
  if (!Array.isArray(items) || items.length === 0) return

  const pathsToLoad = items
    .filter((item) => {
      const info = item.info
      return (
        normalizeSongHotCues(info?.hotCues).length === 0 ||
        normalizeSongMemoryCues(info?.memoryCues).length === 0
      )
    })
    .map((item) => item.filePath)
  if (pathsToLoad.length === 0) return

  const cueMap = await loadSharedSongCueBundles(pathsToLoad, deps)
  if (cueMap.size === 0) return

  for (const item of items) {
    const sharedCues = cueMap.get(String(item.filePath || '').trim())
    const merged = mergeSharedCuesIntoMixtapeInfo(item.info, sharedCues)
    if (merged.changed) {
      item.info = merged.info
    }
  }
}
