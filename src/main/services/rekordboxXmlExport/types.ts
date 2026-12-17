import type {
  RekordboxXmlExportMode,
  RekordboxXmlExportRequest
} from '../../../shared/rekordboxXmlExport'
import type { ISongHotCue, ISongMemoryCue } from '../../../types/globals'
import type { BigIntStats } from 'node:fs'

export const REKORDBOX_XML_EXPORT_CANCELLED = 'REKORDBOX_XML_EXPORT_CANCELLED'

export class RekordboxXmlExportCancelledError extends Error {
  code: string

  constructor(message = '用户取消了 Rekordbox XML 导出') {
    super(message)
    this.name = 'RekordboxXmlExportCancelledError'
    this.code = REKORDBOX_XML_EXPORT_CANCELLED
  }
}

export type RekordboxXmlExportJobControl = {
  cancelled: boolean
}

export type RekordboxXmlExportResolvedTrack = {
  sourcePath: string
  displayName: string
  artist?: string
  composer?: string
  album?: string
  genre?: string
  label?: string
  comment?: string
  year?: string
  trackNumber?: number
  discNumber?: number
  bitrate?: number
  duration?: string
  rating?: number
  colorId?: number
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  setItemId?: string
  setPlaylistUuid?: string
}

export type RekordboxXmlExportSourceVersion = Pick<
  BigIntStats,
  'dev' | 'ino' | 'size' | 'mtimeNs' | 'ctimeNs'
>

export type RekordboxXmlExportPreparedTrack = RekordboxXmlExportResolvedTrack & {
  sourceVersion: RekordboxXmlExportSourceVersion
}

export type RekordboxXmlExportStagedTrack = RekordboxXmlExportPreparedTrack & {
  trackId: number
  outputPath: string
}

type RekordboxXmlExportProgressPayload = {
  id: string
  titleKey: string
  now: number
  total: number
  isInitial?: boolean
  dismiss?: boolean
  noProgress?: boolean
  cancelable?: boolean
  cancelChannel?: string
  cancelPayload?: unknown
}

type RekordboxXmlExportProgressReporter = (
  payload: RekordboxXmlExportProgressPayload
) => void | Promise<void>

export type RekordboxXmlExportRunOptions = {
  request: RekordboxXmlExportRequest
  control: RekordboxXmlExportJobControl
  reportProgress?: RekordboxXmlExportProgressReporter
}
