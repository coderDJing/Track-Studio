import {
  SET_AUTO_ORDER_MODES,
  SET_AUTO_ORDER_PRIORITIES,
  type SetAutoOrderMode,
  type SetAutoOrderPriority
} from '@shared/setAutoOrder'
import { expandBlockMemberIds } from '@shared/setOrderBlocks'

export type SetPreviewBlockRow = {
  id: string
  blockId?: string
}

export function buildSetPreviewBlockRows(
  orderedIds: readonly string[],
  blockByItem: ReadonlyMap<string, string>
): SetPreviewBlockRow[] {
  return orderedIds.map((id) => ({
    id,
    blockId: blockByItem.get(id)
  }))
}

export function rangeSetPreviewIdsBetween(
  orderedIds: readonly string[],
  a: string,
  b: string
): string[] {
  const start = orderedIds.indexOf(a)
  const end = orderedIds.indexOf(b)
  if (start < 0 || end < 0) return []
  return orderedIds.slice(Math.min(start, end), Math.max(start, end) + 1)
}

export function buildReorderedSetPreviewIds(
  orderedIds: readonly string[],
  blockByItem: ReadonlyMap<string, string>,
  sourceIds: readonly string[],
  targetIndex: number
): { next: string[]; movingSet: Set<string> } | null {
  const moving = expandBlockMemberIds(buildSetPreviewBlockRows(orderedIds, blockByItem), sourceIds)
  if (!moving.length) return null
  const movingSet = new Set(moving)
  const remaining = orderedIds.filter((id) => !movingSet.has(id))
  const clampedTarget = Math.max(0, Math.min(orderedIds.length, targetIndex))
  const beforeCount = orderedIds.slice(0, clampedTarget).filter((id) => !movingSet.has(id)).length
  const next = [
    ...remaining.slice(0, beforeCount),
    ...orderedIds.filter((id) => movingSet.has(id)),
    ...remaining.slice(beforeCount)
  ]
  if (next.length !== orderedIds.length || next.every((id, index) => id === orderedIds[index])) {
    return null
  }
  return { next, movingSet }
}

export function stepSetPreviewOrder(
  orderedIds: readonly string[],
  blockByItem: ReadonlyMap<string, string>,
  selectedIds: readonly string[],
  direction: -1 | 1
): { next: string[]; movingSet: Set<string> } | null {
  if (!orderedIds.length || !selectedIds.length) return null
  const validSelected = selectedIds.filter((id) => orderedIds.includes(id))
  if (!validSelected.length) return null
  const moving = expandBlockMemberIds(
    buildSetPreviewBlockRows(orderedIds, blockByItem),
    validSelected
  )
  const positions = moving
    .map((id) => orderedIds.indexOf(id))
    .filter((pos) => pos >= 0)
    .sort((a, b) => a - b)
  if (!positions.length) return null
  const first = positions[0]!
  const last = positions[positions.length - 1]!
  const uniqueCount = new Set(positions).size
  if (last - first + 1 !== uniqueCount) return null

  if (direction < 0) {
    if (first <= 0) return null
    let targetIndex = first - 1
    const prevBlockId = blockByItem.get(orderedIds[targetIndex]!)
    if (prevBlockId) {
      while (targetIndex > 0 && blockByItem.get(orderedIds[targetIndex - 1]!) === prevBlockId) {
        targetIndex -= 1
      }
    }
    return buildReorderedSetPreviewIds(orderedIds, blockByItem, moving, targetIndex)
  }

  if (last >= orderedIds.length - 1) return null
  let afterIndex = last + 1
  const nextBlockId = blockByItem.get(orderedIds[afterIndex]!)
  if (nextBlockId) {
    while (
      afterIndex + 1 < orderedIds.length &&
      blockByItem.get(orderedIds[afterIndex + 1]!) === nextBlockId
    ) {
      afterIndex += 1
    }
  }
  return buildReorderedSetPreviewIds(orderedIds, blockByItem, moving, afterIndex + 1)
}

export function stepSetAutoOrderMode(current: SetAutoOrderMode, delta: -1 | 1): SetAutoOrderMode {
  const idx = SET_AUTO_ORDER_MODES.indexOf(current)
  if (idx < 0) return SET_AUTO_ORDER_MODES[0]
  const nextIdx = Math.max(0, Math.min(SET_AUTO_ORDER_MODES.length - 1, idx + delta))
  return SET_AUTO_ORDER_MODES[nextIdx]!
}

export function stepSetAutoOrderPriority(
  current: SetAutoOrderPriority,
  delta: -1 | 1
): SetAutoOrderPriority {
  const idx = SET_AUTO_ORDER_PRIORITIES.indexOf(current)
  if (idx < 0) return SET_AUTO_ORDER_PRIORITIES[0]
  const nextIdx = Math.max(0, Math.min(SET_AUTO_ORDER_PRIORITIES.length - 1, idx + delta))
  return SET_AUTO_ORDER_PRIORITIES[nextIdx]!
}

export function stepSetPreviewSelection(
  orderedIds: readonly string[],
  selectedIds: readonly string[],
  anchorIndex: number,
  key: 'ArrowUp' | 'ArrowDown' | 'Home' | 'End',
  shiftKey: boolean,
  focusIndex = -1
): { selectedIds: string[]; anchorIndex: number; focusIndex: number } | null {
  if (!orderedIds.length) return null
  const lastSelectId = selectedIds.at(-1)
  const currentIdx =
    focusIndex >= 0 && focusIndex < orderedIds.length
      ? focusIndex
      : lastSelectId
        ? orderedIds.indexOf(lastSelectId)
        : anchorIndex
  const nextIdx =
    key === 'Home'
      ? 0
      : key === 'End'
        ? orderedIds.length - 1
        : currentIdx < 0
          ? key === 'ArrowDown'
            ? 0
            : orderedIds.length - 1
          : Math.max(
              0,
              Math.min(orderedIds.length - 1, currentIdx + (key === 'ArrowDown' ? 1 : -1))
            )
  if (shiftKey) {
    const baseAnchor =
      anchorIndex >= 0 && anchorIndex < orderedIds.length ? anchorIndex : Math.max(0, currentIdx)
    const from = Math.min(baseAnchor, nextIdx)
    const to = Math.max(baseAnchor, nextIdx)
    return {
      selectedIds: orderedIds.slice(from, to + 1),
      anchorIndex: baseAnchor,
      focusIndex: nextIdx
    }
  }
  return {
    selectedIds: [orderedIds[nextIdx]!],
    anchorIndex: nextIdx,
    focusIndex: nextIdx
  }
}
