import type {
  EngineMemoryCueAddress,
  ISongHotCue,
  ISongMemoryCue,
  IRekordboxBeatGridEntry
} from '../types/globals'
import type { PioneerUsbLibraryType, PioneerUsbWriteResponse } from './pioneerUsbWrite'

export type PioneerUsbSongSource = {
  usbUuid?: string
  rootPath: string
  libraryType: PioneerUsbLibraryType
  trackId: number
}

export type PioneerUsbEditScope = {
  source: PioneerUsbSongSource
  libraries: PioneerUsbLibraryType[]
}

// Match the actual write set as well as the file path. Independent libraries
// can reference the same audio and keep different grid and cue files.
export function matchesUsbEditScope(
  song: { pioneerUsbSource?: PioneerUsbSongSource } | null | undefined,
  scope?: PioneerUsbEditScope
) {
  if (!scope) return true
  const current = song?.pioneerUsbSource
  if (!current || !scope.libraries.includes(current.libraryType)) return false
  if (scope.source.usbUuid && current.usbUuid !== scope.source.usbUuid) return false
  return (
    current.libraryType !== scope.source.libraryType || current.trackId === scope.source.trackId
  )
}

export type PioneerUsbSongEdit =
  | { kind: 'set-hot-cue'; cue: ISongHotCue }
  | { kind: 'delete-hot-cue'; slot: number }
  | { kind: 'add-memory-cue'; cue: ISongMemoryCue; newLoop?: boolean }
  | { kind: 'set-active-loop'; sec: number; loopEndSec: number; activeLoop: boolean }
  | {
      kind: 'delete-memory-cue'
      sec: number
      engineCue?: EngineMemoryCueAddress
      isLoop?: boolean
      loopEndSec?: number
    }
  | { kind: 'shift-grid'; offsetMs: number; plan?: import('./pioneerUsbGrid').UsbGridPlan }
  /** 天龙 U 盘：用 FRKB 网格替换调整后网格。Pioneer 走 shift-grid 的 replace 命令。 */
  | { kind: 'replace-grid'; beatGridMap: import('./songBeatGridMapV2').SongBeatGridMapV2 }
  /** 写入调性；key 为 FRKB 调性文本（如 "Am"、"Db"）。 */
  | { kind: 'set-key'; key: string }
  /** 在曲目备注开头写入或更新能量/舞池分标签（如 "[E82 D76]"），保留原有备注正文。 */
  | { kind: 'set-energy-comment'; commentTag: string }
  /** 写入曲目评分（0-5）和/或颜色标签 ID（0-8）。 */
  | { kind: 'set-track-attributes'; rating?: number; colorId?: number }

export type PioneerUsbSongEditRequest = {
  source: PioneerUsbSongSource
  filePath: string
  sharedAnalysisRevision?: string
  edit: PioneerUsbSongEdit
}

export type PioneerUsbSongEditResult = {
  usbScope?: PioneerUsbEditScope
  filePath: string
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  rekordboxGridEntries?: IRekordboxBeatGridEntry[]
  rating?: number
  colorId?: number
}

export type PioneerUsbSongEditResponse = PioneerUsbWriteResponse<PioneerUsbSongEditResult>
