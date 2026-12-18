import fs from 'fs-extra'
import { isNeteasePendingPath } from '../../shared/netease'
import { isQqPendingPath } from '../../shared/qqMusic'
import { mainFilePathKey } from '../filePathComparison'
import { listSetItemsByPlaylist, loadSetOrderBlocks, type SetItemRecord } from '../setListDb'
import store from '../store'
import { getSongsAnalyseResult } from '../utils'
import { resolveSetItemAbsPath } from './setCustody'
import { removeSetItemsByIdsWithCustodyCleanup } from '../ipc/setListHandlers'

export type SetDeduplicateProgressPayload = {
  titleKey: string
  now: number
  total: number
  isInitial?: boolean
}

export type SetDeduplicateSummary = {
  scannedCount: number
  analyzeFailedCount: number
  duplicatesRemovedCount: number
  removedItemIds: string[]
  fingerprintMode: 'pcm' | 'file'
  durationMs: number
  progressId: string
}

export type DeduplicateCandidateItem = Pick<SetItemRecord, 'id' | 'filePath'>

const isPendingSetPath = (filePath: string): boolean =>
  isNeteasePendingPath(filePath) || isQqPendingPath(filePath)

export const resolveSetDeduplicatePathKey = (
  filePath: string,
  resolveAbsPath: (p: string) => string = resolveSetItemAbsPath
): { isPending: boolean; absPath: string; pathKey: string } => {
  const trimmed = String(filePath || '').trim()
  if (isPendingSetPath(trimmed)) {
    return {
      isPending: true,
      absPath: trimmed,
      pathKey: `pending:${trimmed}`
    }
  }
  const absPath = resolveAbsPath(trimmed)
  return {
    isPending: false,
    absPath,
    pathKey: mainFilePathKey(absPath)
  }
}

/**
 * 在按 SET 顺序排好序的条目中筛选出需要移除的重复条目 ID。
 *
 * 分组规则：
 * - 若条目对应本地文件已有指纹哈希，按 `fp:<hash>` 分组（同路径与不同路径的相同音频归为一组）；
 * - 否则（待下载占位、缺失文件或指纹分析失败），按 `path:<pathKey>` 分组（仅合并同路径重复）。
 *
 * 保留规则（3B）：
 * - 若同一重复组内存在处于顺序锁定块（`set_order_blocks`）中的条目，优先保留其中最靠前的那一条；
 * - 否则保留组内最靠前（`sort_order` 最小）的那一条；
 * - 组内其余条目全部移除。
 */
export function selectDuplicateSetItemIds(
  items: readonly DeduplicateCandidateItem[],
  lockedItemIds: ReadonlySet<string>,
  hashByPathKey: ReadonlyMap<string, string>,
  resolveAbsPath: (p: string) => string = resolveSetItemAbsPath
): string[] {
  if (items.length <= 1) return []

  const groups = new Map<string, DeduplicateCandidateItem[]>()
  for (const item of items) {
    const { isPending, pathKey } = resolveSetDeduplicatePathKey(item.filePath, resolveAbsPath)
    const hash = !isPending ? hashByPathKey.get(pathKey) : undefined
    const groupKey = hash ? `fp:${hash}` : `path:${pathKey}`
    const list = groups.get(groupKey)
    if (list) list.push(item)
    else groups.set(groupKey, [item])
  }

  const toRemove = new Set<string>()
  for (const group of groups.values()) {
    if (group.length <= 1) continue
    const keeper = group.find((item) => lockedItemIds.has(item.id)) ?? group[0]
    for (const item of group) {
      if (item.id !== keeper.id) {
        toRemove.add(item.id)
      }
    }
  }

  return items.filter((item) => toRemove.has(item.id)).map((item) => item.id)
}

export async function deduplicateSetPlaylist(options: {
  playlistUuid: string
  progressId: string
  onProgress?: (payload: SetDeduplicateProgressPayload) => void
}): Promise<SetDeduplicateSummary> {
  const { playlistUuid, progressId, onProgress } = options
  const startedAt = Date.now()
  const mode: 'pcm' | 'file' = store.settingConfig?.fingerprintMode === 'file' ? 'file' : 'pcm'

  const pushProgress = (
    titleKey: string,
    now: number,
    total: number,
    extra?: { isInitial?: boolean }
  ) => {
    onProgress?.({ titleKey, now, total, isInitial: extra?.isInitial })
  }

  try {
    pushProgress('playlist.deduplicateProgressScanning', 0, 1, { isInitial: true })

    const items = listSetItemsByPlaylist(playlistUuid, { requireComplete: true })
    const orderBlocks = loadSetOrderBlocks(playlistUuid, { persistNormalized: false })
    const lockedItemIds = new Set<string>(orderBlocks.flatMap((block) => block.itemIds))

    const uniqueAbsPathByKey = new Map<string, string>()
    for (const item of items) {
      const { isPending, absPath, pathKey } = resolveSetDeduplicatePathKey(item.filePath)
      if (isPending || !absPath || uniqueAbsPathByKey.has(pathKey)) continue
      uniqueAbsPathByKey.set(pathKey, absPath)
    }

    const existingPathsToAnalyze: string[] = []
    for (const absPath of uniqueAbsPathByKey.values()) {
      try {
        if (await fs.pathExists(absPath)) {
          existingPathsToAnalyze.push(absPath)
        }
      } catch {}
    }

    pushProgress('playlist.deduplicateProgressScanning', 1, 1)

    if (items.length <= 1) {
      pushProgress('playlist.deduplicateProgressFinished', 1, 1)
      return {
        scannedCount: items.length,
        analyzeFailedCount: 0,
        duplicatesRemovedCount: 0,
        removedItemIds: [],
        fingerprintMode: mode,
        durationMs: Date.now() - startedAt,
        progressId
      }
    }

    const hashByPathKey = new Map<string, string>()
    let analyzeFailedCount = 0

    if (existingPathsToAnalyze.length > 0) {
      const analysisTotal = existingPathsToAnalyze.length
      pushProgress('playlist.deduplicateProgressAnalyzing', 0, analysisTotal)
      const { songsAnalyseResult, errorSongsAnalyseResult } = await getSongsAnalyseResult(
        existingPathsToAnalyze,
        (processed: number) => {
          pushProgress(
            'playlist.deduplicateProgressAnalyzing',
            Math.min(processed, analysisTotal),
            analysisTotal
          )
        },
        mode
      )
      pushProgress('playlist.deduplicateProgressAnalyzing', analysisTotal, analysisTotal)

      analyzeFailedCount = errorSongsAnalyseResult.length
      for (const analysed of songsAnalyseResult) {
        const hash = analysed?.sha256_Hash
        const filePath = analysed?.file_path
        if (!hash || hash === 'error' || !filePath) continue
        hashByPathKey.set(mainFilePathKey(filePath), hash)
      }
    }

    const duplicateItemIds = selectDuplicateSetItemIds(items, lockedItemIds, hashByPathKey)
    if (duplicateItemIds.length === 0) {
      pushProgress('playlist.deduplicateProgressFinished', 1, 1)
      return {
        scannedCount: items.length,
        analyzeFailedCount,
        duplicatesRemovedCount: 0,
        removedItemIds: [],
        fingerprintMode: mode,
        durationMs: Date.now() - startedAt,
        progressId
      }
    }

    pushProgress('playlist.deduplicateProgressRemoving', 0, duplicateItemIds.length)
    const removedCount = await removeSetItemsByIdsWithCustodyCleanup(duplicateItemIds)
    if (removedCount > 0) {
      // 同步规范化顺序锁定块，清理已移除的条目并解散不足 2 首的块
      loadSetOrderBlocks(playlistUuid)
    }
    pushProgress(
      'playlist.deduplicateProgressRemoving',
      duplicateItemIds.length,
      duplicateItemIds.length
    )
    pushProgress('playlist.deduplicateProgressFinished', 1, 1)

    return {
      scannedCount: items.length,
      analyzeFailedCount,
      duplicatesRemovedCount: removedCount,
      removedItemIds: removedCount > 0 ? duplicateItemIds : [],
      fingerprintMode: mode,
      durationMs: Date.now() - startedAt,
      progressId
    }
  } catch (error) {
    pushProgress('playlist.deduplicateProgressFailed', 1, 1)
    throw error
  }
}
