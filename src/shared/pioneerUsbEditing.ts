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
  | { kind: 'delete-memory-cue'; sec: number; engineCue?: EngineMemoryCueAddress }
  | { kind: 'shift-grid'; offsetMs: number; plan?: import('./pioneerUsbGrid').UsbGridPlan }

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
}

export type PioneerUsbSongEditResponse = PioneerUsbWriteResponse<PioneerUsbSongEditResult>
