import { nextTick } from 'vue'
import type { IDir, ISongInfo } from 'src/types/globals'
import type { SongsAreaPaneKey, useRuntimeStore } from '@renderer/stores/runtime'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { neteaseSongMatchesPath, resolveNeteaseSongIdFromPathAliases } from '@shared/netease'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { focusSongFromGlobalSearch, type GlobalSongSearchTarget } from './focusSongFromGlobalSearch'
import { icloudOpen } from './icloudLibrary'
import emitter from './mitt'
import { t } from './translate'

type DeckKey = 'top' | 'bottom'
type LocalFocusLibraryName = GlobalSongSearchTarget['libraryName']

const LOCAL_FOCUS_LIBRARIES = new Set<string>([
  'FilterLibrary',
  'CuratedLibrary',
  'SetLibrary',
  'RecycleBin'
])

const resolveRowKey = (song: ISongInfo) => song.setItemId || song.mixtapeItemId || song.filePath

const containsUuid = (node: IDir | undefined, targetUuid: string): boolean => {
  if (!node) return false
  if (node.uuid === targetUuid) return true
  if (!Array.isArray(node.children)) return false
  return node.children.some((child) => containsUuid(child, targetUuid))
}

const resolveRootLibraryNameByPlaylistUUID = (
  runtime: ReturnType<typeof useRuntimeStore>,
  playlistUUID: string
): LocalFocusLibraryName | null => {
  const roots = runtime.libraryTree?.children
  if (!Array.isArray(roots)) return null
  for (const root of roots) {
    if (LOCAL_FOCUS_LIBRARIES.has(root.dirName) && containsUuid(root, playlistUUID)) {
      return root.dirName as LocalFocusLibraryName
    }
  }
  return null
}

const matchesDeckSong = (
  item: ISongInfo,
  song: ISongInfo,
  normalizedDeckPath: string,
  normalizePath: (value: string) => string
) => {
  if (song.setItemId && item.setItemId && item.setItemId === song.setItemId) return true
  if (song.mixtapeItemId && item.mixtapeItemId && item.mixtapeItemId === song.mixtapeItemId) {
    return true
  }
  if (normalizePath(item.filePath) === normalizedDeckPath) return true
  if (song.qqMusicOrigin && item.qqMusicOrigin?.mid === song.qqMusicOrigin.mid) return true
  if (neteaseSongMatchesPath(item, song.filePath, normalizePath)) return true
  const deckNeteaseId = resolveNeteaseSongIdFromPathAliases(song)
  return Boolean(deckNeteaseId && resolveNeteaseSongIdFromPathAliases(item) === deckNeteaseId)
}

export async function locateHorizontalBrowseDeckSong(
  runtime: ReturnType<typeof useRuntimeStore>,
  deck: DeckKey
) {
  const song = runtime.horizontalBrowseDecks[deck === 'top' ? 'topSong' : 'bottomSong']
  if (!song?.filePath) return

  const normalizePath = (value: string) =>
    normalizeFilePathForComparison(
      value,
      isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
    )
  const normalizedDeckPath = normalizePath(song.filePath)
  const loadedRowKey = resolveRowKey(song)

  // 1. 优先检查当前已打开的歌单窗格：若曲目已在当前列表中，直接原位定位闪烁，不切换歌单。
  const openPanes: SongsAreaPaneKey[] = runtime.songsAreaPanels.splitEnabled
    ? runtime.songsAreaPanels.activePane === 'right'
      ? ['right', 'left']
      : ['left', 'right']
    : ['single']

  for (const pane of openPanes) {
    const paneState = runtime.songsAreaPanels.panes[pane]
    if (!paneState?.songListUUID || !Array.isArray(paneState.songInfoArr)) continue
    const matches = paneState.songInfoArr.filter((item) =>
      matchesDeckSong(item, song, normalizedDeckPath, normalizePath)
    )
    const target =
      matches.find(
        (item) =>
          (!!song.setItemId && item.setItemId === song.setItemId) ||
          (!!song.mixtapeItemId && item.mixtapeItemId === song.mixtapeItemId) ||
          resolveRowKey(item) === loadedRowKey
      ) || matches[0]
    if (target) {
      emitter.emit('songsArea/focus-song', {
        pane,
        songListUUID: paneState.songListUUID,
        filePath: target.filePath,
        rowKey: resolveRowKey(target),
        flash: true,
        waitForListStabilize: false
      })
      return
    }
  }

  // 2. 当前歌单不含该曲目：根据载入轨道时记录的来源歌单自动跳转并定位。
  const sourceUUID = String(
    deck === 'top'
      ? runtime.horizontalBrowseDecks.topSongListUUID
      : runtime.horizontalBrowseDecks.bottomSongListUUID
  ).trim()
  if (!sourceUUID) return

  const activePane: SongsAreaPaneKey = runtime.songsAreaPanels.splitEnabled
    ? runtime.songsAreaPanels.activePane
    : 'single'

  const rootLibraryName = resolveRootLibraryNameByPlaylistUUID(runtime, sourceUUID)
  if (rootLibraryName) {
    await focusSongFromGlobalSearch(
      runtime,
      activePane,
      {
        libraryName: rootLibraryName,
        songListUUID: sourceUUID,
        filePath: song.filePath,
        rowKey: loadedRowKey
      },
      false
    )
    return
  }

  if (sourceUUID === EXTERNAL_PLAYLIST_UUID) {
    icloudOpen.value = false
    runtime.setSongsAreaActivePane(activePane)
    runtime.songsArea.songListUUID = EXTERNAL_PLAYLIST_UUID
    await nextTick()
    const targetPane = runtime.songsAreaPanels.activePane
    emitter.emit('songsArea/focus-song', {
      pane: targetPane,
      songListUUID: EXTERNAL_PLAYLIST_UUID,
      filePath: song.filePath,
      rowKey: loadedRowKey,
      flash: true,
      waitForListStabilize: false,
      stopOnPlaylistChange: true,
      onMiss: () => {
        if (
          runtime.songsAreaPanels.activePane !== targetPane ||
          runtime.songsArea.songListUUID !== EXTERNAL_PLAYLIST_UUID
        )
          return
        void import('@renderer/components/confirmDialog').then(({ default: confirm }) =>
          confirm({
            title: t('dialog.hint'),
            content: [t('search.globalSongLocateFailed'), song.filePath],
            confirmShow: false,
            canCopyText: true
          })
        )
      }
    })
  }
}
