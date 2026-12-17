import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { classifySongOrigin, resolveCoreLibraryNameByUuid } from './songCartOrigin'
import {
  resolveSongTransfer,
  type SongTransferDecision,
  type SongTransferTarget
} from './songTransferRules'

/** 根据目标歌单 UUID 与节点类型构造规则引擎使用的目标对象。 */
export const buildListTransferTarget = (
  uuid: string,
  nodeType: string | undefined,
  title: string
): SongTransferTarget | null => {
  if (!uuid) return null
  if (nodeType === 'setList') return { kind: 'setList', uuid, title }
  if (nodeType === 'mixtapeList') return { kind: 'mixtapeList', uuid, title }
  if (nodeType === 'songList') {
    const libraryName = resolveCoreLibraryNameByUuid(uuid)
    if (libraryName === 'FilterLibrary' || libraryName === 'CuratedLibrary') {
      return { kind: 'songList', uuid, title, libraryName }
    }
  }
  return null
}

/** 构造普通拖拽（非购物车）主曲目的轻量占位，用于 dragover 阶段与规则表对齐预判。 */
const resolvePlainDragSampleSong = (
  runtime: ReturnType<typeof useRuntimeStore>
): ISongInfo | null => {
  const sample =
    runtime.externalLibraryDrag?.primarySong ??
    runtime.externalLibraryDrag?.selected[0] ??
    runtime.draggingPrimarySong
  if (sample) return sample
  const filePath = runtime.draggingSongFilePaths[0]
  if (!filePath) return null
  return {
    filePath,
    fileName: filePath.split(/[/\\]/).pop() || filePath,
    fileFormat: '',
    cover: null,
    title: undefined,
    artist: undefined,
    album: undefined,
    duration: '',
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: undefined
  }
}

/**
 * 评估普通列表拖拽（application/x-song-drag）是否能落到目标歌单，并给出正确的 dropEffect。
 * 与购物车拖出共用 resolveSongTransfer，避免出现“光标能放、松手无反应”的分歧。
 */
export const evaluatePlainDragOnList = (
  runtime: ReturnType<typeof useRuntimeStore>,
  target: SongTransferTarget | null
): { allowed: boolean; dropEffect: 'copy' | 'move' | 'none'; decision?: SongTransferDecision } => {
  if (!target || runtime.songDragCartOnly || runtime.songDragMode === 'external') {
    return { allowed: false, dropEffect: 'none' }
  }
  const sourceUuid = String(runtime.dragSourceSongListUUID || '').trim()
  const targetUuid =
    target.kind === 'songList' || target.kind === 'setList' || target.kind === 'mixtapeList'
      ? target.uuid
      : ''
  if (!sourceUuid || (targetUuid && sourceUuid === targetUuid)) {
    return { allowed: false, dropEffect: 'none' }
  }
  const sample = resolvePlainDragSampleSong(runtime)
  if (!sample) return { allowed: false, dropEffect: 'none' }
  const effectiveSourceUuid = String(sample.savedFilterSourceUuid || sourceUuid || '').trim()
  const originKind = classifySongOrigin(effectiveSourceUuid, sample)
  const decision = resolveSongTransfer({ originKind }, target)
  if (!decision.ok) return { allowed: false, dropEffect: 'none', decision }
  if (
    decision.action === 'move' &&
    targetUuid &&
    runtime.draggingSongFilePaths.length <= 1 &&
    effectiveSourceUuid === targetUuid
  ) {
    return { allowed: false, dropEffect: 'none' }
  }
  const dropEffect = decision.action === 'move' || decision.action === 'restore' ? 'move' : 'copy'
  return { allowed: true, dropEffect, decision }
}
