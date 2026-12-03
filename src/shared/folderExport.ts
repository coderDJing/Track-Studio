export type FolderExportOptions = {
  fileNameStyle?: 'original' | 'setOrder'
  generateM3u8?: boolean
}

export type FolderExportSummary = {
  total: number
  failed: number
  skipped: number
  errorMessages: string[]
  exportedPaths: string[]
  removedPaths: string[]
  removedSetItemIds: string[]
  cancelled?: boolean
  playlistWriteFailed?: boolean
  libraryUpdateFailed?: boolean
}
