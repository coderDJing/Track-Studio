import { shallowReactive } from 'vue'
import type { ISongHotCue, ISongInfo } from 'src/types/globals'
import { sameRendererFilePath } from './filePathComparison'

// 仅供波形预览。列表数据仍由保存后的广播更新，避免未确认的编辑影响筛选和导出。
const pending = shallowReactive(new Map<string, { filePath: string; hotCues: ISongHotCue[] }>())

export function previewSetHotCues(song: ISongInfo, hotCues: ISongHotCue[]) {
  if (!song.setItemId) return
  const id = song.setItemId
  const edit = { filePath: song.filePath, hotCues }
  pending.set(id, edit)
  return () => {
    if (pending.get(id) === edit) pending.delete(id)
  }
}

export function resolveWaveformHotCues(song: ISongInfo) {
  const edit = song.setItemId && pending.get(song.setItemId)
  return edit && sameRendererFilePath(edit.filePath, song.filePath)
    ? edit.hotCues
    : (song.hotCues ?? [])
}
