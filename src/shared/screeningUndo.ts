export type ScreeningUndoOptions = {
  captureScreeningUndo?: boolean
  screeningTrackNumber?: number
}

export type ScreeningUndoResult =
  | {
      ok: true
      filePath: string
      removedPath: string
      playlistTrackNumber?: number
      libraryUpdateFailed?: boolean
    }
  | { ok: false; reason: 'changed' | 'expired' | 'failed' }
