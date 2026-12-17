import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import type {
  ISongsAreaPaneRuntimeState,
  SongsAreaDjPlaylist,
  SongsAreaPaneKey,
  SplitSongsAreaPaneKey
} from '@renderer/stores/runtime'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { NETEASE_DOWNLOADED_UUID } from '@shared/netease'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import { isSavedSongFilterUuid } from '@renderer/stores/savedSongFilters'

type RuntimeStore = ReturnType<typeof useRuntimeStore>

export const cloneSongsAreaPaneState = (
  state: ISongsAreaPaneRuntimeState
): ISongsAreaPaneRuntimeState => ({
  songListUUID: String(state.songListUUID || ''),
  djPlaylist: state.djPlaylist
    ? { ...state.djPlaylist, browser: { ...state.djPlaylist.browser } }
    : undefined,
  searchQuery: String(state.searchQuery || ''),
  compatibleKeyOnly: !!state.compatibleKeyOnly,
  songInfoArr: Array.isArray(state.songInfoArr) ? [...state.songInfoArr] : [],
  missingWaveformFilePaths: Array.isArray(state.missingWaveformFilePaths)
    ? [...state.missingWaveformFilePaths]
    : [],
  totalSongCount: Number(state.totalSongCount || 0),
  selectedSongFilePath: Array.isArray(state.selectedSongFilePath)
    ? [...state.selectedSongFilePath]
    : [],
  scrollTop: Number.isFinite(state.scrollTop) ? state.scrollTop : 0,
  scrollLeft: Number.isFinite(state.scrollLeft) ? state.scrollLeft : 0,
  columnCacheByMode: Object.fromEntries(
    Object.entries(state.columnCacheByMode || {}).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.map((item) => ({ ...item })) : []
    ])
  ) as ISongsAreaPaneRuntimeState['columnCacheByMode']
})

const buildPaneStateWithSongList = (
  source: ISongsAreaPaneRuntimeState,
  songListUUID: string
): ISongsAreaPaneRuntimeState => ({
  ...cloneSongsAreaPaneState(source),
  songListUUID,
  djPlaylist: undefined,
  searchQuery: '',
  compatibleKeyOnly: false,
  songInfoArr: [],
  missingWaveformFilePaths: [],
  totalSongCount: 0,
  selectedSongFilePath: [],
  scrollTop: 0,
  scrollLeft: 0
})

const isPanePlaylistUUID = (uuid: string) => {
  if (uuid === NETEASE_DOWNLOADED_UUID || isQqPlaylistUuid(uuid) || isSavedSongFilterUuid(uuid))
    return true
  if (/^(usb|desktop|serato|traktor|engineDj):/.test(uuid)) return true
  const type = libraryUtils.getLibraryTreeByUUID(uuid)?.type
  return type === 'songList' || type === 'setList' || type === 'mixtapeList'
}

const syncPlayingSongListDataFromVisiblePane = (runtime: RuntimeStore) => {
  const playingSongListUUID = String(runtime.playingData.playingSongListUUID || '')
  if (!playingSongListUUID || playingSongListUUID === EXTERNAL_PLAYLIST_UUID) return
  // 保留开始播放时的 QQ 筛选顺序及已解析的试听地址。
  if (isQqPlaylistUuid(playingSongListUUID)) return

  const paneOrder = runtime.songsAreaPanels.splitEnabled
    ? (['left', 'right'] as const)
    : (['single'] as const)
  const matching = paneOrder.filter(
    (pane) => runtime.songsAreaPanels.panes[pane].songListUUID === playingSongListUUID
  )
  const matchedPane =
    matching.find((pane) => runtime.songsAreaPanels.panes[pane].songInfoArr.length > 0) ??
    matching[0]
  if (!matchedPane) return
  const nextArr = runtime.songsAreaPanels.panes[matchedPane].songInfoArr
  if (nextArr.length === 0 && runtime.playingData.playingSongListData.length > 0) return

  runtime.playingData.playingSongListData = nextArr
}

export const getSongsAreaOppositePane = (pane: SplitSongsAreaPaneKey): SplitSongsAreaPaneKey =>
  pane === 'left' ? 'right' : 'left'

export const activateSongsAreaPane = (runtime: RuntimeStore, pane: SongsAreaPaneKey) => {
  runtime.setSongsAreaActivePane(pane)
}

export const clearSongsAreaPaneBySongListUUID = (runtime: RuntimeStore, songListUUID: string) => {
  for (const pane of ['single', 'left', 'right'] as const) {
    if (runtime.songsAreaPanels.panes[pane].songListUUID === songListUUID) {
      runtime.clearSongsAreaPaneState(pane)
    }
  }
}

export const replaceSongsAreaPaneSongList = (
  runtime: RuntimeStore,
  pane: SongsAreaPaneKey,
  songListUUID: string,
  djPlaylist?: SongsAreaDjPlaylist
) => {
  const paneState = runtime.songsAreaPanels.panes[pane]
  const nextState =
    paneState.songListUUID === songListUUID
      ? cloneSongsAreaPaneState(paneState)
      : buildPaneStateWithSongList(paneState, songListUUID)
  nextState.djPlaylist = djPlaylist
  runtime.assignSongsAreaPaneState(pane, nextState)
}

export const showSongListInPane = (
  runtime: RuntimeStore,
  pane: SplitSongsAreaPaneKey,
  songListUUID: string,
  djPlaylist?: SongsAreaDjPlaylist
) => {
  const panes = runtime.songsAreaPanels.panes
  const otherPane = getSongsAreaOppositePane(pane)

  if (runtime.songsAreaPanels.splitEnabled) {
    if (panes[pane].songListUUID === songListUUID) {
      runtime.setSongsAreaActivePane(pane)
      syncPlayingSongListDataFromVisiblePane(runtime)
      return
    }
    replaceSongsAreaPaneSongList(runtime, pane, songListUUID, djPlaylist)
    runtime.setSongsAreaActivePane(pane)
    syncPlayingSongListDataFromVisiblePane(runtime)
    return
  }

  const singleSnapshot = cloneSongsAreaPaneState(panes.single)
  const currentIsPlaylist = isPanePlaylistUUID(singleSnapshot.songListUUID)
  const preserveSnapshot = currentIsPlaylist ? singleSnapshot : null
  const paneSnapshot =
    currentIsPlaylist && singleSnapshot.songListUUID === songListUUID
      ? singleSnapshot
      : buildPaneStateWithSongList(singleSnapshot, songListUUID)
  paneSnapshot.djPlaylist = djPlaylist

  // Move the live state object with its mounted view instead of cloning the retained list.
  const retainedPane = singleSnapshot.songListUUID === songListUUID ? pane : otherPane
  if (preserveSnapshot) {
    const spare = panes[retainedPane]
    panes[retainedPane] = panes.single
    panes.single = spare
    if (retainedPane === pane) {
      runtime.assignSongsAreaPaneState(otherPane, preserveSnapshot)
    } else {
      runtime.assignSongsAreaPaneState(pane, paneSnapshot)
    }
  } else {
    runtime.assignSongsAreaPaneState(pane, paneSnapshot)
    runtime.clearSongsAreaPaneState(otherPane)
  }
  runtime.songsAreaPanels.splitEnabled = true
  runtime.setSongsAreaActivePane(pane)
  syncPlayingSongListDataFromVisiblePane(runtime)
}

export const exitSongsAreaSplit = (runtime: RuntimeStore, paneToKeep: SplitSongsAreaPaneKey) => {
  const panes = runtime.songsAreaPanels.panes
  const spare = panes.single
  panes.single = panes[paneToKeep]
  panes[paneToKeep] = spare
  runtime.songsAreaPanels.splitEnabled = false
  runtime.setSongsAreaActivePane('single')
  syncPlayingSongListDataFromVisiblePane(runtime)
}

export const resolveSongsAreaPaneForLibraryClick = (runtime: RuntimeStore): SongsAreaPaneKey => {
  if (!runtime.songsAreaPanels.splitEnabled) return 'single'
  const activePane = runtime.songsAreaPanels.activePane
  if (activePane === 'left' || activePane === 'right') return activePane
  return 'left'
}
