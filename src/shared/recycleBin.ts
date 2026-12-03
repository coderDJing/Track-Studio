export const RECYCLE_BIN_UUID = '__recycle_bin__'
export const RECYCLE_BIN_BUSY = 'RECYCLE_BIN_BUSY'

export type RecycleBinRestoreRequest = { filePaths?: string[]; targetPlaylistUuid?: string }

export type RecycleBinRestoreSummary = {
  total: number
  restored: number
  missingPlaylist: number
  missingRecord: number
  missingFile: number
  failed: number
  removedPaths: string[]
  playlistUuids: string[]
  missingPlaylistPaths: string[]
  failedPaths: string[]
  renamedPaths: string[]
  libraryUpdateFailed?: boolean
}
