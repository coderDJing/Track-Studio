import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { sameRendererFilePath } from './filePathComparison'
import emitter from '@renderer/utils/mitt'

type Runtime = ReturnType<typeof useRuntimeStore>
const requests = { browser: 0, top: 0, bottom: 0 }

export function beginPlaybackSelection(target: keyof typeof requests) {
  const request = ++requests[target]
  return () => request === requests[target]
}

export function beginSongListSelection(mode: Runtime['mainWindowBrowseMode'], shiftKey = false) {
  const target = mode === 'browser' ? 'browser' : mode === 'edit' || !shiftKey ? 'top' : 'bottom'
  return { target, isCurrent: beginPlaybackSelection(target) } as const
}

export function selectBrowserSong(
  runtime: Runtime,
  listUUID: string,
  songs: ISongInfo[],
  song: ISongInfo
) {
  requests.browser++
  const playing = runtime.playingData
  const previous = playing.playingSong
  const replay = sameRendererFilePath(previous?.filePath, song.filePath)
  const sourceChanged =
    playing.playingSongListUUID !== listUUID ||
    previous?.mixtapeItemId !== song.mixtapeItemId ||
    previous?.setItemId !== song.setItemId

  if (runtime.mainWindowPlaybackHandoff?.targetMode === 'browser')
    runtime.mainWindowPlaybackHandoff = null
  playing.playingSongListUUID = listUUID
  playing.playingSongListData = songs
  playing.playingSong = song
  if (replay) {
    if (sourceChanged) emitter.emit('player/replay-current-song', 'reload-source')
    else emitter.emit('player/replay-current-song')
  }
}
