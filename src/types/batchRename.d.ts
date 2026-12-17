import type { ISongInfo } from './globals'

export type IBatchRenameTemplateToken =
  | 'title'
  | 'artist'
  | 'bpm'
  | 'key'
  | 'album'
  | 'genre'
  | 'label'
  | 'year'
  | 'trackNo'
  | 'fileName'
  | 'albumArtist'
  | 'discNo'
  | 'comment'
  | 'duration'

export type IBatchRenameTemplateSegment =
  | {
      id: string
      type: 'text'
      value: string
    }
  | {
      id: string
      type: 'token'
      token: IBatchRenameTemplateToken
    }

export interface IBatchRenameTemplatePreset {
  id: string
  name: string
  segments: IBatchRenameTemplateSegment[]
  createdAt: number
  updatedAt: number
  isDefault?: boolean
  isBuiltin?: boolean
}

export interface IBatchRenameTrackInput {
  order: number
  songListUUID?: string
  songListPath?: string
  filePath: string
  fileName: string
  title?: string
  artist?: string
  album?: string
  genre?: string
  label?: string
  duration?: string
  key?: string
  bpm?: number
}

export type IBatchRenamePreviewStatus =
  | 'executable'
  | 'unchanged'
  | 'invalid_chars'
  | 'too_long'
  | 'source_missing'
  | 'source_changed'
  | 'metadata_unreadable'
  | 'invalid_name'

export interface IBatchRenamePreviewItem {
  sourceRevision?: import('../shared/trackMetadataEdit').TrackMetadataRevision
  requiresRenameId?: string
  id: string
  order: number
  songListUUID?: string
  filePath: string
  originalFileName: string
  targetBaseName: string
  targetFileName: string
  status: IBatchRenamePreviewStatus
  track: IBatchRenameTrackInput
}

export interface IBatchRenamePreviewResult {
  items: IBatchRenamePreviewItem[]
}

export type IBatchRenameExecutionStatus =
  | 'library_update_incomplete'
  | 'success'
  | 'hand_skipped'
  | 'unchanged'
  | 'invalid_chars'
  | 'too_long'
  | 'invalid_name'
  | 'source_missing'
  | 'source_changed'
  | 'metadata_unreadable'
  | 'file_in_use'
  | 'permission_denied'
  | 'target_exists'
  | 'cancelled'
  | 'failed'

export interface IBatchRenameExecutionRequestItem extends IBatchRenamePreviewItem {
  selected: boolean
}

export interface IBatchRenameExecutionResultItem {
  recoveryFilePath?: string
  id: string
  order: number
  filePath: string
  originalFileName: string
  targetFileName: string
  status: IBatchRenameExecutionStatus
}

export interface IBatchRenameExecutionSummary {
  total: number
  success: number
  failed: number
  skipped: number
  cancelled: number
}

export interface IBatchRenameExecutionResult {
  summary: IBatchRenameExecutionSummary
  items: IBatchRenameExecutionResultItem[]
  updates: Array<{
    song: Pick<ISongInfo, 'filePath' | 'fileName'> & Partial<ISongInfo>
    oldFilePath: string
  }>
}
