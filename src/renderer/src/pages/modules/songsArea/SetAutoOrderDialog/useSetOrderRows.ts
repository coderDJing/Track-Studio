import { computed, type Ref } from 'vue'
import { t } from '@renderer/utils/translate'
import {
  getSetOrderTempoHints,
  type SetAutoOrderPlans,
  type SetAutoOrderResult,
  type SetAutoOrderSong,
  type SetAutoOrderMode
} from '@shared/setAutoOrder'
import { diagnoseSetTransitions } from '@shared/setTransitions'
import type { SetOrderBlock } from '@shared/setOrderBlocks'

export function useSetOrderRows({
  tracks,
  mode,
  plans,
  blocks,
  selectedIds,
  previewOrderIds,
  bridge,
  bridgeOrder
}: {
  tracks: Ref<SetAutoOrderSong[]>
  mode: Ref<SetAutoOrderMode>
  plans: Ref<SetAutoOrderPlans | undefined>
  blocks: Ref<SetOrderBlock[]>
  selectedIds: Ref<string[]>
  previewOrderIds: Ref<string[] | null>
  bridge: Ref<Extract<SetAutoOrderResult, { status: 'bridged' }> | undefined>
  bridgeOrder: Ref<string[] | undefined>
}) {
  const baseOrder = computed(
    () => previewOrderIds.value ?? plans.value?.modes[mode.value]?.orderedIds ?? []
  )
  const orderedPreviewIds = computed(() => bridgeOrder.value ?? baseOrder.value)
  const byId = computed(() => {
    const map = new Map(tracks.value.map((song, index) => [song.setItemId, { song, index }]))
    for (const song of bridge.value?.additions ?? []) map.set(song.setItemId, { song, index: -1 })
    return map
  })
  const songsInOrder = (ids: readonly string[]) => ids.map((id) => byId.value.get(id)!.song)
  const orderedSongs = computed(() => songsInOrder(orderedPreviewIds.value))
  const transitions = computed(() => diagnoseSetTransitions(orderedSongs.value))
  const preview = computed(() => {
    const plan = plans.value?.modes[mode.value]
    const orderedIds = orderedPreviewIds.value
    if (!plan || !orderedIds.length) return []
    const hints = new Set(
      previewOrderIds.value || bridgeOrder.value
        ? getSetOrderTempoHints(orderedSongs.value)
        : plan.tempoHintBefore
    )
    return orderedIds.map((id, i) => {
      const row = byId.value.get(id)!
      const previous = i > 0 ? byId.value.get(orderedIds[i - 1]!)?.song : undefined
      const hint =
        hints.has(row.song.setItemId) && previous
          ? t('playlist.setAutoOrderTempoGap', {
              from: previous.bpmDisplay,
              to: row.song.bpmDisplay
            })
          : ''
      return { ...row, hint, transition: transitions.value[i] }
    })
  })
  const blockByItem = computed(() => {
    const map = new Map<string, string>()
    for (const block of blocks.value) {
      for (const id of block.itemIds) map.set(id, block.id)
    }
    return map
  })
  // Inter-track notes are rows in the same window, so their heights are
  // included in scroll offsets even when they're outside the viewport.
  const selected = computed(() => new Set(selectedIds.value))
  const tableRows = computed(() =>
    preview.value
      .flatMap((row, position) => {
        const blockId = blockByItem.value.get(row.song.setItemId) || ''
        const previousId =
          position > 0 ? blockByItem.value.get(preview.value[position - 1].song.setItemId) : ''
        const nextId =
          position + 1 < preview.value.length
            ? blockByItem.value.get(preview.value[position + 1].song.setItemId)
            : ''
        const continuesUp = !!blockId && previousId === blockId
        const continuesDown = !!blockId && nextId === blockId
        const blockEdge = !blockId
          ? ''
          : !continuesUp && !continuesDown
            ? 'single'
            : !continuesUp
              ? 'start'
              : !continuesDown
                ? 'end'
                : 'mid'
        const track = {
          ...row,
          position,
          isHint: false,
          blockId,
          blockEdge,
          selected: selected.value.has(row.song.setItemId)
        }
        return row.hint
          ? [
              { ...track, isHint: true, blockEdge: continuesUp ? 'mid' : '', selected: false },
              track
            ]
          : [track]
      })
      .map((row, rowIndex) => ({ ...row, rowIndex }))
  )
  const rowKeys = () =>
    tableRows.value.map((row) => (row.isHint ? 'hint:' : 'track:') + row.song.setItemId)

  /** 行索引 → 曲目序号：这一行之前有多少首曲目。 */
  function rowIndexToTrackIndex(rowIndex: number) {
    const rows = tableRows.value
    const limit = Math.max(0, Math.min(rowIndex, rows.length))
    let count = 0
    for (let index = 0; index < limit; index += 1) if (!rows[index]!.isHint) count += 1
    return count
  }

  /** 曲目序号 → 行索引：缝隙开在这一行之前；落在末尾时返回总行数。 */
  function trackIndexToRowIndex(trackIndex: number) {
    const rows = tableRows.value
    let seen = 0
    for (let index = 0; index < rows.length; index += 1) {
      if (rows[index]!.isHint) continue
      if (seen === trackIndex) return index
      seen += 1
    }
    return rows.length
  }

  return {
    baseOrder,
    orderedPreviewIds,
    orderedSongs,
    songsInOrder,
    preview,
    transitions,
    blockByItem,
    tableRows,
    rowKeys,
    rowIndexToTrackIndex,
    trackIndexToRowIndex
  }
}
