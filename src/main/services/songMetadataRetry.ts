import path from 'node:path'
import type { ISongInfo } from '../../types/globals'

// Older scans could persist a failed MP3 metadata read as a complete cache entry.
export const hasFailedMp3Metadata = (info: ISongInfo): boolean =>
  typeof info.filePath === 'string' &&
  path.extname(info.filePath).toLowerCase() === '.mp3' &&
  !String(info.duration || '').trim() &&
  String(info.title || '').trim() === String(info.fileName || '').trim() &&
  !String(info.artist || '').trim() &&
  !info.bitrate

export const needsMetadataRetry = (info: ISongInfo): boolean =>
  typeof info.comment !== 'string' || info.analysisOnly === true || hasFailedMp3Metadata(info)
