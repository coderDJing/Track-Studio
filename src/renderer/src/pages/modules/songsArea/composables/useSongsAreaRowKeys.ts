import { computed, type ComputedRef } from 'vue'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { getSavedFilterTrackKey } from '@renderer/stores/savedSongFilters'
import type { ISongsAreaPaneRuntimeState } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import type { ISongInfo } from 'src/types/globals'

// SET 和混音列表中，同一路径可对应多行。保持选区按条目区分，文件操作时再转回路径。
export function useSongsAreaRowKeys(
  songsAreaState: ISongsAreaPaneRuntimeState,
  savedFilterActive: ComputedRef<boolean>
) {
  const listType = computed(
    () => libraryUtils.getLibraryTreeByUUID(songsAreaState.songListUUID)?.type
  )
  const isMixtapeListView = computed(() => listType.value === 'mixtapeList')
  const isSetListView = computed(() => listType.value === 'setList')
  const getRowKey = (song: ISongInfo) =>
    savedFilterActive.value
      ? getSavedFilterTrackKey(song)
      : isMixtapeListView.value && song.mixtapeItemId
        ? song.mixtapeItemId
        : song.setItemId || song.filePath
  const resolveSelectedFilePaths = (keys?: string[]) => {
    const selectedKeys = keys ?? songsAreaState.selectedSongFilePath
    if (!isMixtapeListView.value && !isSetListView.value && !savedFilterActive.value)
      return selectedKeys
    const map = new Map<string, string>()
    for (const item of songsAreaState.songInfoArr) {
      if (item.mixtapeItemId) {
        map.set(item.mixtapeItemId, item.filePath)
      }
      if (item.setItemId) {
        map.set(item.setItemId, item.filePath)
      }
    }
    return selectedKeys
      .map((key) => map.get(key) || key)
      .filter((p) => typeof p === 'string' && p.length > 0)
  }
  const songListRootDir = computed(() =>
    songsAreaState.songListUUID === RECORDING_LIBRARY_UUID
      ? 'library/RecordingLibrary'
      : isMixtapeListView.value
        ? ''
        : libraryUtils.findDirPathByUuid(songsAreaState.songListUUID) || ''
  )
  return { isMixtapeListView, isSetListView, getRowKey, resolveSelectedFilePaths, songListRootDir }
}
