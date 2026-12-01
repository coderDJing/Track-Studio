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

export type PioneerUsbSongEdit =
  | { kind: 'set-hot-cue'; cue: ISongHotCue }
  | { kind: 'delete-hot-cue'; slot: number }
  | { kind: 'add-memory-cue'; cue: ISongMemoryCue; newLoop?: boolean }
  | { kind: 'delete-memory-cue'; sec: number; engineCue?: EngineMemoryCueAddress }
  | { kind: 'shift-grid'; offsetMs: number }

export type PioneerUsbSongEditRequest = {
  source: PioneerUsbSongSource
  filePath: string
  edit: PioneerUsbSongEdit
}

export type PioneerUsbSongEditResult = {
  filePath: string
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  rekordboxGridEntries?: IRekordboxBeatGridEntry[]
}

export type PioneerUsbSongEditResponse = PioneerUsbWriteResponse<PioneerUsbSongEditResult>
