import type { SetCueAnswer, SetCuePreview } from './setCueSelection'
// DeviceSQL playlist IDs are unsigned 32-bit numbers. Keep history IDs in a
// separate range so the browser and its playback state cannot confuse them.
export const PIONEER_HISTORY_ROOT_ID = 0x10_0000_0000_0000

export const getPioneerHistoryId = (nodeId: number) =>
  Number.isSafeInteger(nodeId) &&
  nodeId > PIONEER_HISTORY_ROOT_ID &&
  nodeId <= PIONEER_HISTORY_ROOT_ID + 0xffffffff
    ? nodeId - PIONEER_HISTORY_ROOT_ID
    : null

export type PioneerHistoryImportRequest = {
  cueAnswer?: SetCueAnswer
  rootPath: string
  libraryType: 'deviceLibrary' | 'oneLibrary' | 'engineLibrary'
  playlistId: number
  playlistUuid?: string
  acceptedMissingRows?: string[]
  expectedRows?: string[]
}

export type PioneerHistorySource = Pick<
  PioneerHistoryImportRequest,
  'rootPath' | 'libraryType' | 'playlistId'
>

export type PioneerHistoryImportResult =
  | SetCuePreview
  | {
      status: 'preview'
      rowKeys: string[]
      missing: { rowKey: string; position: number; name: string }[]
    }
  | { status: 'imported'; count: number; completeHistory?: { name: string; entriesHash: string } }
  | { status: 'destination-unavailable' }
