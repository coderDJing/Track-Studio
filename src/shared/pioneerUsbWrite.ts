import type { UsbSyncRequest, UsbTreeEdit } from './pioneerUsbSync'
import type { EngineMemoryCueAddress } from '../types/globals'

export type PioneerUsbLibraryType = 'deviceLibrary' | 'oneLibrary' | 'engineLibrary'

/** ANLZ stores milliseconds; permit floating point representation error only. */
export const hasPioneerUsbCueMillisecondPrecision = (sec: number): boolean =>
  Number.isFinite(sec) && Math.abs(sec * 1000 - Math.round(sec * 1000)) <= 1e-6

/** Slots follow FRKB's zero-based A–H numbering. All times are seconds. */
export type PioneerUsbCue = {
  engineCue?: EngineMemoryCueAddress
  source?: string
  slot?: number
  sec: number
  loopEndSec?: number
  loopNumerator?: number
  loopDenominator?: number
  comment?: string
  colorIndex?: number
  color?: string
  activeLoop?: boolean
}

export type PioneerUsbWriteOperation =
  | { kind: 'edit-tree'; edit: UsbTreeEdit }
  | ({ kind: 'manage-library' } & Pick<UsbSyncRequest, 'action' | 'revision' | 'choices'>)
  | {
      kind: 'reorder'
      playlistId: number
      trackIds: number[]
      expectedTrackIds?: number[]
      expectedPaths?: string[]
      expectedPlaylistName?: string
    }
  | { kind: 'add-to-playlist'; playlistId: number; trackIds: number[] }
  | {
      kind: 'remove-from-playlist'
      playlistId: number
      trackIds: number[]
      expectedTrackIds?: number[]
      memberPositions?: number[]
    }
  | { kind: 'delete-tracks'; trackIds: number[] }
  | { kind: 'delete-playlist'; playlistId: number; deleteExclusiveTracks: boolean }
  | {
      kind: 'delete-history'
      historyId: number
      expectedName: string
      expectedEntriesHash?: string
    }
  | { kind: 'set-cues'; trackId: number; hotCues: PioneerUsbCue[]; memoryCues: PioneerUsbCue[] }
  | {
      kind: 'shift-grid'
      trackId: number
      offsetMs: number
      plan?: import('./pioneerUsbGrid').UsbGridPlan
    }
  | { kind: 'set-key'; trackId: number; key: string }
  | { kind: 'set-energy-comment'; trackId: number; commentTag: string }
  | {
      kind: 'set-track-attributes'
      updates: PioneerUsbTrackAttributeUpdate[]
    }

export type PioneerUsbTrackAttributeUpdate = {
  trackId: number
  rating?: number
  colorId?: number
}

export type PioneerUsbWriteRequest = {
  usbUuid?: string
  sharedAnalysisRevision?: string
  rootPath: string
  libraryType: PioneerUsbLibraryType
  operation: PioneerUsbWriteOperation
}

export const requiresPioneerUsbDeleteConfirmation = (kind: PioneerUsbWriteOperation['kind']) =>
  kind === 'delete-tracks' ||
  kind === 'delete-playlist' ||
  kind === 'delete-history' ||
  kind === 'manage-library'

export type PioneerUsbWriteSummary = {
  libraries: PioneerUsbLibraryType[]
  changedFileCount: number
  deletedTrackCount: number
  deletedFiles: string[]
  deletedTrackFilePaths?: string[]
  preservedSharedFileCount: number
  deletedHistory?: { name: string; trackCount: number }
}

export type PioneerUsbWritePreview = {
  token: string
  summary: PioneerUsbWriteSummary
}

export type PioneerUsbWriteResponse<T = PioneerUsbWriteSummary> =
  { ok: true; result: T } | { ok: false; error: string; sharedAnalysisRevision?: string }
