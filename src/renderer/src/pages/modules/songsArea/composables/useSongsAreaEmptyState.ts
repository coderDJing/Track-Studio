import { computed, type Ref } from 'vue'
import { t } from '@renderer/utils/translate'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { isNeteaseVirtualUuid } from '@shared/netease'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import type { ISongInfo, ISongsAreaColumn } from '../../../../../../types/globals'

type SongsAreaEmptyState = {
  songListUUID: string
  songInfoArr: ISongInfo[]
  searchQuery?: string
}

export function useSongsAreaEmptyState({
  isRequesting,
  songsAreaState,
  columnData,
  compatibleKeyFilterActive,
  hasSavedFilter
}: {
  isRequesting: Ref<boolean>
  songsAreaState: SongsAreaEmptyState
  columnData: Ref<ISongsAreaColumn[]>
  compatibleKeyFilterActive: Ref<boolean>
  hasSavedFilter?: Ref<boolean>
}) {
  const hasClearableFilter = computed(
    () =>
      compatibleKeyFilterActive.value ||
      Boolean(songsAreaState.searchQuery?.trim()) ||
      columnData.value.some((c) => Boolean(c.filterActive))
  )
  const hasActiveFilter = computed(() => Boolean(hasSavedFilter?.value) || hasClearableFilter.value)
  const isRecycleBinView = computed(() => songsAreaState.songListUUID === RECYCLE_BIN_UUID)
  const isRecordingLibraryView = computed(
    () => songsAreaState.songListUUID === RECORDING_LIBRARY_UUID
  )
  const shouldShowEmptyState = computed(
    () => !isRequesting.value && songsAreaState.songListUUID && !songsAreaState.songInfoArr.length
  )
  const emptyTitleText = computed(() => {
    if (hasActiveFilter.value) return t('filters.noResults')
    if (isRecycleBinView.value) return t('recycleBin.noDeletionRecords')
    return t('tracks.noTracks')
  })
  const emptyHintText = computed(() => {
    if (hasActiveFilter.value) return t('filters.noResultsHint')
    if (
      isRecycleBinView.value ||
      isRecordingLibraryView.value ||
      isNeteaseVirtualUuid(songsAreaState.songListUUID) ||
      isQqPlaylistUuid(songsAreaState.songListUUID)
    )
      return ''
    return t('tracks.noTracksHint')
  })

  return {
    hasClearableFilter,
    shouldShowEmptyState,
    emptyTitleText,
    emptyHintText
  }
}
