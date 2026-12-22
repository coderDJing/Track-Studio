import { toRaw } from 'vue'
import type { LibraryDirectoryRename } from '@shared/fileSystemOperation'
import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { rendererFilePathKey } from './filePathComparison'
import { retainQueueOrigin } from './playbackQueueSnapshot'
import emitter from './mitt'

function patchList<T>(rows: T[], patch: (item: T) => T) {
  const source = toRaw(rows)
  let next = source
  source.forEach((item, index) => {
    const updated = patch(item)
    if (updated === item) return
    if (next === source) next = source.slice()
    next[index] = updated
  })
  return next === source ? rows : next
}

function directoryMapper({ oldPath, newPath }: LibraryDirectoryRename) {
  const key = rendererFilePathKey(oldPath)
  return (value: string) => {
    const path = rendererFilePathKey(value)
    if (path !== key && !path.startsWith(key + '/')) return undefined
    return newPath + value.slice(oldPath.length)
  }
}

function createRenamePatch(directory: LibraryDirectoryRename, relative?: LibraryDirectoryRename) {
  // 用平台路径键判断目录归属，保留新路径的原始大小写，包括 Windows 上仅改大小写的情况。
  const renamedPath = directoryMapper(directory)
  const path = (value: string) => renamedPath(value) ?? value
  const relativePath = relative && directoryMapper(relative)
  const changedRows = new WeakMap<ISongInfo, ISongInfo>()
  const song = (row: ISongInfo) => {
    const original = toRaw(row)
    const existing = changedRows.get(original)
    if (existing) return existing
    const filePath = renamedPath(row.filePath)
    const root = row.waveformPreviewListRoot
    const waveformRoot = root ? (renamedPath(root) ?? relativePath?.(root)) : undefined
    if (!filePath && !waveformRoot) return row
    const updated = { ...original, filePath: filePath ?? row.filePath }
    if (waveformRoot) updated.waveformPreviewListRoot = waveformRoot
    changedRows.set(original, updated)
    return updated
  }
  const songs = (rows: ISongInfo[]) => patchList(rows, song)
  return { path, renamedPath, song, songs }
}

export type LibraryRenamePatch = ReturnType<typeof createRenamePatch>

// 重命名不切换歌单。只有真正位于改名目录下的文件才需要改路径，SET 的外部引用通常不变。
export function applyLibraryDirectoryRename(
  runtime: ReturnType<typeof useRuntimeStore>,
  directory: LibraryDirectoryRename,
  relative?: LibraryDirectoryRename
) {
  const patch = createRenamePatch(directory, relative)
  for (const pane of Object.values(runtime.songsAreaPanels.panes)) {
    const songs = patch.songs(pane.songInfoArr)
    if (songs !== pane.songInfoArr) pane.songInfoArr = songs
    const selection = patchList(pane.selectedSongFilePath, patch.path)
    if (selection !== pane.selectedSongFilePath) pane.selectedSongFilePath = selection
    const missing = patchList(pane.missingWaveformFilePaths, patch.path)
    if (missing !== pane.missingWaveformFilePaths) pane.missingWaveformFilePaths = missing
  }
  const queue = (rows: ISongInfo[]) => {
    const next = patch.songs(rows)
    return next === rows ? rows : retainQueueOrigin(rows, next)
  }
  const playing = runtime.playingData
  const nextQueue = queue(playing.playingSongListData)
  if (nextQueue !== playing.playingSongListData) playing.playingSongListData = nextQueue
  const decks = runtime.horizontalBrowseDecks
  const top = queue(decks.topSongListData)
  const bottom = queue(decks.bottomSongListData)
  if (top !== decks.topSongListData) decks.topSongListData = top
  if (bottom !== decks.bottomSongListData) decks.bottomSongListData = bottom
  const external = patch.songs(runtime.externalPlaylist.songs)
  if (external !== runtime.externalPlaylist.songs) runtime.externalPlaylist.songs = external

  // 同步各窗格未筛选的原始行，避免清除搜索后旧路径重新出现。
  emitter.emit('library/directory-renamed', patch)
  // 已加载的曲目保留对象引用，避免播放器把改路径当作切歌。尚在加载时改用新路径请求。
  if (playing.playingSong) {
    const next = patch.song(playing.playingSong)
    if (next !== playing.playingSong) {
      if (runtime.isSwitchingSong) playing.playingSong = next
      else Object.assign(playing.playingSong, next)
    }
  }
  for (const current of [decks.topSong, decks.bottomSong]) {
    if (!current) continue
    const next = patch.song(current)
    if (next !== current) Object.assign(current, next)
  }
}
