/**
 * 幽灵拖拽（ghost drag）的几何计算。
 *
 * 关键约束：命中测试只用「原始行几何」（未让位前的位置），
 * 让位位移只是视觉效果。否则行让位会改变指针下的行，进而改变插入点，形成抖动回路。
 */

export type GhostPointerHit = {
  /** 指针落在哪一行原始槽位上；越界时为 null。 */
  hoverIndex: number | null
  /** 插入到该原始索引之前；落在被拖行上或越界时为 null。 */
  insertIndex: number | null
}

export type GhostHitInput = {
  pointerY: number
  /** 列表内容顶部（未让位）的 clientY。 */
  rowsTop: number
  rowHeight: number
  rowCount: number
  /** 被拖走的行原始索引，升序。 */
  draggedIndexes: readonly number[]
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** 行高不可用或列表为空时返回空命中，调用方据此不显示缝隙。 */
export function hitTestGhostInsertIndex(input: GhostHitInput): GhostPointerHit {
  const { pointerY, rowsTop, rowHeight, rowCount, draggedIndexes } = input
  if (!(rowHeight > 0) || rowCount <= 0) return { hoverIndex: null, insertIndex: null }

  const raw = (pointerY - rowsTop) / rowHeight
  if (raw < 0) return { hoverIndex: null, insertIndex: 0 }
  if (raw >= rowCount) return { hoverIndex: null, insertIndex: rowCount }

  const hoverIndex = clamp(Math.floor(raw), 0, rowCount - 1)
  // 落在自己原来的槽位上：既不让位，也不允许落点，避免出现「原地多出一段空隙」。
  if (draggedIndexes.includes(hoverIndex)) return { hoverIndex, insertIndex: null }

  return {
    hoverIndex,
    insertIndex: clamp(Math.round(raw), 0, rowCount)
  }
}

/**
 * 落点是否等于当前顺序。
 * 被拖行在原列表里连续、且插入点换算到「剩余行」后仍在原位时，顺序不变，不该裂开缝隙。
 */
export function isGhostGapNoop(draggedIndexes: readonly number[], insertIndex: number): boolean {
  if (!draggedIndexes.length) return true
  const first = draggedIndexes[0]
  const contiguous = draggedIndexes.every((value, offset) => value === first + offset)
  if (!contiguous) return false
  const movingBefore = draggedIndexes.filter((index) => index < insertIndex).length
  return insertIndex - movingBefore === first
}

/** 缝隙高度 = 被拖行数 × 行高；原位空槽保留，所以缝隙是额外多出来的。 */
export function resolveGhostGapHeight(draggedCount: number, rowHeight: number): number {
  if (!(rowHeight > 0) || draggedCount <= 0) return 0
  return draggedCount * rowHeight
}

/** 某一原始行需要向下让开多少像素；插入点及其之后的行整体下移。 */
export function resolveGhostRowShift(input: {
  index: number
  insertIndex: number | null
  gapHeight: number
}): number {
  const { index, insertIndex, gapHeight } = input
  if (insertIndex === null || gapHeight <= 0) return 0
  return index >= insertIndex ? gapHeight : 0
}

/** 把行索引映射成行 key 集合对应的升序索引列表。 */
export function resolveDraggedIndexes(
  rowKeys: readonly string[],
  itemIds: readonly string[]
): number[] {
  if (!itemIds.length) return []
  const moving = new Set(itemIds)
  const out: number[] = []
  for (let index = 0; index < rowKeys.length; index += 1) {
    if (moving.has(rowKeys[index])) out.push(index)
  }
  return out
}
