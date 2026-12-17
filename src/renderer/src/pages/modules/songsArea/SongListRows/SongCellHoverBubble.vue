<script setup lang="ts">
import { computed, type Ref } from 'vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { hasDjFrkbAnalysisField } from '@shared/djFrkbAnalysis'
import type { ISongInfo, ISongsAreaColumn } from '../../../../../../types/globals'

export interface SongCellHoverBubbleBridge {
  hoveredCellKey: Ref<string | null>
  visibleSongsWithIndex: Ref<Array<{ song: ISongInfo; idx: number }>>
  visibleColumns: Ref<ISongsAreaColumn[]>
  cellRefMap: Record<string, HTMLElement | null>
  getCellKey: (song: ISongInfo, colKey: string) => string
  getCellTitle: (song: ISongInfo, colKey: string) => string
  hasCuratedArtistBadge: (song: ISongInfo, colKey: string) => boolean
  hasBeatGridQualityBadge: (song: ISongInfo, colKey: string) => boolean
}

const props = defineProps<{
  bridge: SongCellHoverBubbleBridge
}>()

const target = computed(() => {
  const key = props.bridge.hoveredCellKey.value
  if (!key) return null
  const dom = props.bridge.cellRefMap[key]
  if (!dom) return null
  const columns = props.bridge.visibleColumns.value
  const rows = props.bridge.visibleSongsWithIndex.value
  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const song = rows[rowIdx].song
    for (let colIdx = 0; colIdx < columns.length; colIdx++) {
      const colKey = columns[colIdx].key
      if (
        colKey === 'cover' ||
        colKey === 'myTags' ||
        colKey === 'waveformPreview' ||
        colKey === 'rating' ||
        colKey === 'color'
      )
        continue
      if (props.bridge.getCellKey(song, colKey) !== key) continue
      if (
        props.bridge.hasCuratedArtistBadge(song, colKey) ||
        props.bridge.hasBeatGridQualityBadge(song, colKey)
      ) {
        return null
      }
      const title = props.bridge.getCellTitle(song, colKey).trim()
      if (!title) return null
      const anchor = dom.classList.contains('cell-title--qq-pending')
        ? (dom.querySelector<HTMLElement>('.playlist-search-text') ?? dom)
        : dom
      const alwaysShow =
        song.externalSourceKind === 'usb' &&
        ((colKey === 'bpm' && hasDjFrkbAnalysisField(song, 'grid')) ||
          (colKey === 'key' && hasDjFrkbAnalysisField(song, 'key')))
      return {
        key,
        dom: anchor,
        title,
        alwaysShow
      }
    }
  }
  return null
})
</script>

<template>
  <bubbleBox
    v-if="target"
    :key="target.key"
    :dom="target.dom"
    :title="target.title"
    :only-when-overflow="!target.alwaysShow"
  />
</template>
