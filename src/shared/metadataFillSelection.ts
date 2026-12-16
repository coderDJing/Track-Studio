export interface MetadataFillSelection {
  selectedIds: string[]
  anchorId: string | null
  activeId: string | null
}

export function emptyMetadataFillSelection(): MetadataFillSelection {
  return { selectedIds: [], anchorId: null, activeId: null }
}

function rangeIds(ids: string[], fromId: string, toId: string) {
  const from = ids.indexOf(fromId)
  const to = ids.indexOf(toId)
  if (from < 0 || to < 0) return [toId]
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  return ids.slice(start, end + 1)
}

export function clickMetadataFillRow(
  ids: string[],
  state: MetadataFillSelection,
  id: string,
  modifiers: { shift: boolean; toggle: boolean }
): MetadataFillSelection {
  if (!ids.includes(id)) return state
  if (modifiers.toggle) {
    const selected = new Set(state.selectedIds)
    if (selected.has(id)) selected.delete(id)
    else selected.add(id)
    return {
      selectedIds: ids.filter((item) => selected.has(item)),
      anchorId: id,
      activeId: id
    }
  }
  if (modifiers.shift && state.anchorId) {
    return {
      selectedIds: rangeIds(ids, state.anchorId, id),
      anchorId: state.anchorId,
      activeId: id
    }
  }
  return { selectedIds: [id], anchorId: id, activeId: id }
}

export function moveMetadataFillSelection(
  ids: string[],
  state: MetadataFillSelection,
  delta: 1 | -1,
  extend: boolean
): MetadataFillSelection {
  if (!ids.length) return state
  const currentIndex = state.activeId ? ids.indexOf(state.activeId) : -1
  const nextIndex =
    currentIndex < 0
      ? delta > 0
        ? 0
        : ids.length - 1
      : Math.min(ids.length - 1, Math.max(0, currentIndex + delta))
  const activeId = ids[nextIndex]!
  if (extend) {
    const anchorId = state.anchorId || state.activeId || activeId
    return {
      selectedIds: rangeIds(ids, anchorId, activeId),
      anchorId,
      activeId
    }
  }
  return {
    selectedIds: state.selectedIds.filter((id) => ids.includes(id)),
    anchorId: activeId,
    activeId
  }
}

export function toggleMetadataFillActive(
  ids: string[],
  state: MetadataFillSelection
): MetadataFillSelection {
  if (!ids.length) return state
  const activeId = state.activeId && ids.includes(state.activeId) ? state.activeId : ids[0]!
  return clickMetadataFillRow(ids, { ...state, activeId }, activeId, {
    shift: false,
    toggle: true
  })
}

export function selectAllMetadataFillRows(
  ids: string[],
  state: MetadataFillSelection
): MetadataFillSelection {
  if (!ids.length) return emptyMetadataFillSelection()
  return {
    selectedIds: [...ids],
    anchorId: state.anchorId && ids.includes(state.anchorId) ? state.anchorId : ids[0]!,
    activeId: state.activeId && ids.includes(state.activeId) ? state.activeId : ids[0]!
  }
}

export function clearMetadataFillSelection(activeId: string | null = null): MetadataFillSelection {
  return { selectedIds: [], anchorId: activeId, activeId }
}
