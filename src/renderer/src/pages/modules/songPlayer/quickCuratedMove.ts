import { loadRecentDialogSelectedSongListUUIDs } from '@renderer/components/selectSongListDialogNav'
import { hasWindowPlaybackScope } from '@renderer/composables/usePlaybackHotkeyCapture'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { localPlayerActionsAllowed } from '@renderer/utils/activeSongListContext'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { resolveLibraryTransferActionModeForPlayback } from '@renderer/utils/libraryTransfer'
import libraryUtils from '@renderer/utils/libraryUtils'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import { resolvePlaybackEffectiveSourceUuid } from './playbackSavedFilterSource'
import type { usePlayerControlsLogic } from './usePlayerControlsLogic'

type Runtime = ReturnType<typeof useRuntimeStore>
type MoveActions = Pick<
  ReturnType<typeof usePlayerControlsLogic>,
  'moveToLikeLibrary' | 'handleMoveSong' | 'prepareQuickMove'
>

function findPlaylist(runtime: Runtime, library: 'FilterLibrary' | 'CuratedLibrary', uuid: string) {
  const root = runtime.libraryTree.children?.find(
    (node) => node.type === 'library' && node.dirName === library
  )
  if (!root || !uuid) return null
  const node = libraryUtils.getLibraryTreeByUUID(uuid, root)
  return node?.type === 'songList' && node.dirName ? node : null
}

export function resolveScreeningSource(runtime: Runtime) {
  const { playingSong: song, playingSongListUUID: listUuid } = runtime.playingData
  if (
    runtime.mainWindowBrowseMode !== 'browser' ||
    runtime.miniPlayerSession.open ||
    !song?.filePath ||
    !localPlayerActionsAllowed(song) ||
    song.qqMusicOrigin ||
    isNeteaseStreamSong(song) ||
    resolveLibraryTransferActionModeForPlayback(listUuid, song) !== 'move'
  )
    return null
  const sourceUuid = resolvePlaybackEffectiveSourceUuid(listUuid, song)
  if (!findPlaylist(runtime, 'FilterLibrary', sourceUuid)) return null
  return { song, listUuid, sourceUuid }
}

export const findCuratedPlaylist = (runtime: Runtime, uuid: string) =>
  findPlaylist(runtime, 'CuratedLibrary', uuid)

// 菜单提示和按键共用同一目标。最近一项失效时不能悄悄移入更早的歌单。
export function resolveQuickCuratedMove(runtime: Runtime) {
  const source = resolveScreeningSource(runtime)
  if (!source) return null

  const [uuid] = loadRecentDialogSelectedSongListUUIDs(
    'CuratedLibrary',
    runtime.setting.recentDialogSelectedSongListMaxCount ?? 10
  )
  const playlist = findCuratedPlaylist(runtime, uuid)
  const path = playlist && libraryUtils.findDirPathByUuid(uuid)
  return {
    filePath: source.song.filePath,
    listUuid: source.listUuid,
    sourceUuid: source.sourceUuid,
    target: playlist && path ? { uuid, name: playlist.dirName, path } : null
  }
}

export function createQuickCuratedMove(
  runtime: Runtime,
  actions: MoveActions,
  enabled: () => boolean
) {
  let checking = false
  const available = () => enabled() && !runtime.isSwitchingSong && hasWindowPlaybackScope(runtime)
  return async () => {
    if (checking || !available()) return
    const selection = resolveQuickCuratedMove(runtime)
    if (!selection) return
    const { target } = selection
    if (!target) return actions.moveToLikeLibrary()

    const finishCheck = actions.prepareQuickMove()
    if (!finishCheck) return
    checking = true
    let exists = false
    try {
      exists = await window.electron.ipcRenderer.invoke(
        'dirPathExists',
        target.path,
        target.uuid,
        'songList'
      )
    } catch (error) {
      console.error('Failed to verify the last curated playlist', error)
    } finally {
      checking = false
    }
    // 核对磁盘期间可能已经切歌、切换曲库或重新选过目标。
    if (!finishCheck() || !available()) return
    const current = resolveQuickCuratedMove(runtime)
    if (
      !current ||
      !sameRendererFilePath(current.filePath, selection.filePath) ||
      current.listUuid !== selection.listUuid ||
      current.sourceUuid !== selection.sourceUuid
    )
      return
    if (!exists || current.target?.uuid !== target.uuid || current.target.path !== target.path) {
      return actions.moveToLikeLibrary()
    }
    await actions.handleMoveSong(target.uuid, {
      libraryName: 'CuratedLibrary',
      actionMode: 'move',
      notifyOnMove: true
    })
  }
}
