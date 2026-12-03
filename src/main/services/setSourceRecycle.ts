import fs from 'node:fs/promises'
import type { SetSourceRecycleRequest } from '../../shared/djSourceRecycle'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'
import { log } from '../log'
import { moveFileToRecycleBin } from '../recycleBinService'
import { findSetItemsByFilePath, listSetItemsByIds, removeSetItemsByIds } from '../setListDb'
import store from '../store'
import { createDjSourceRecycleGuard } from './djSourceRecycleGuard'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import { resolveSetItemAbsPath } from './setCustody'

export function requestedSetRecycleIds(request: SetSourceRecycleRequest | string[] | undefined) {
  const entries = Array.isArray(request)
    ? request
    : Array.isArray(request?.items)
      ? request.items.map((item) => item?.itemId)
      : []
  return [
    ...new Set(
      (entries ?? [])
        .filter((id): id is string => typeof id === 'string' && !!id.trim())
        .map((id) => id.trim())
    )
  ]
}

export async function recycleSetSources(request: SetSourceRecycleRequest | string[]) {
  const ids = requestedSetRecycleIds(request)
  const result = {
    total: ids.length,
    success: 0,
    failed: 0,
    retained: 0,
    recycledCount: 0,
    removedPaths: [] as string[],
    removedSetItemIds: [] as string[]
  }
  const db = getLibraryDb()
  const libraryDir = store.databaseDir
  const expectedPaths = Array.isArray(request)
    ? undefined
    : new Map(
        request.items.map(({ itemId, filePath }) => [itemId.trim(), mainFilePathKey(filePath)])
      )
  const verify =
    !Array.isArray(request) && request.recyclePlan
      ? createDjSourceRecycleGuard(request.recyclePlan)
      : undefined
  const groups = new Map<string, { filePath: string; ids: string[] }>()
  for (const item of listSetItemsByIds(ids, { requireComplete: true })) {
    const filePath = resolveSetItemAbsPath(item.filePath)
    const key = mainFilePathKey(filePath)
    if (!key || (expectedPaths && expectedPaths.get(item.id) !== key)) continue
    const group = groups.get(key) ?? { filePath, ids: [] }
    group.ids.push(item.id)
    groups.set(key, group)
  }

  for (const [key, group] of groups) {
    const assertContext = () => {
      assertLibraryMergeMutationAllowed()
      if (db !== getLibraryDb() || libraryDir !== store.databaseDir)
        throw new Error('DJ_RECYCLE_CONTEXT_CHANGED')
    }
    const currentIds = () =>
      listSetItemsByIds(group.ids, { requireComplete: true })
        .filter((item) => mainFilePathKey(resolveSetItemAbsPath(item.filePath)) === key)
        .map((item) => item.id)
    const hasOtherReferences = () => {
      const selected = new Set(group.ids)
      return findSetItemsByFilePath(group.filePath, { requireComplete: true }).some(
        (item) => !selected.has(item.id)
      )
    }
    const assertSameMappings = () => {
      assertContext()
      if (currentIds().length !== group.ids.length) throw new Error('DJ_RECYCLE_SET_CHANGED')
    }
    const assertCanMove = () => {
      assertSameMappings()
      if (hasOtherReferences()) throw new Error('DJ_RECYCLE_SET_CHANGED')
    }
    try {
      assertSameMappings()
      if (hasOtherReferences()) {
        if (verify) await verify(group.filePath, assertSameMappings)
        assertSameMappings()
        result.retained += 1
      } else {
        const moved = await moveFileToRecycleBin(group.filePath, {
          originalPlaylistPath: null,
          sourceType: 'set_export_after_delete',
          verifySource: verify
            ? () => verify(group.filePath, assertCanMove)
            : async () => {
                const stat = await fs.lstat(group.filePath)
                if (!stat.isFile()) throw new Error('DJ_RECYCLE_SOURCE_CHANGED')
                assertCanMove()
                return { stat, beforeUnlink: async () => assertCanMove() }
              }
        })
        if (moved.status !== 'moved') throw new Error(moved.error || 'DJ_RECYCLE_SOURCE_CHANGED')
        result.removedPaths.push(group.filePath)
        result.recycledCount += 1
      }

      assertContext()
      const removable = currentIds()
      const removed = removeSetItemsByIds(removable)
      if (removed === removable.length) result.removedSetItemIds.push(...removable)
      else if (removed) {
        const remaining = new Set(
          listSetItemsByIds(removable, { requireComplete: true }).map(({ id }) => id)
        )
        result.removedSetItemIds.push(...removable.filter((id) => !remaining.has(id)))
      }
    } catch (error) {
      log.error('[setList] recycle exported source failed', { filePath: group.filePath, error })
    }
  }

  result.success = result.removedSetItemIds.length
  result.failed = result.total - result.success
  return result
}
