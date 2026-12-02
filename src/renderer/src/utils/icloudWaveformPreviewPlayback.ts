import type { ISongInfo } from 'src/types/globals'
import { isIcloudPlaybackUrl } from '@shared/icloudLibrary'
import { isQqOnlineTrackPath, isQqPendingPath, isQqVirtualTrackPath } from '@shared/qqMusic'
import { isIcloudWaveformPath } from './icloudWaveformPreview'
import { prepareCloudPlayback } from './icloudPlayback'

export function isIcloudWaveformPreviewSource(song?: ISongInfo | null, filePath?: string) {
  const path = String(filePath || song?.filePath || '').trim()
  return Boolean(song?.icloudOrigin) || isIcloudWaveformPath(path)
}

/** Never wrap a logical iCloud key as a local preview URL. */
export function toSafePreviewUrl(filePath: string) {
  const raw = (filePath || '').trim()
  if (!raw) return ''
  if (raw.startsWith('blob:')) return raw
  if (raw.startsWith('frkb-preview://')) {
    if (raw.startsWith('frkb-preview://icloud/') && !isIcloudPlaybackUrl(raw)) return ''
    return raw
  }
  if (
    isIcloudWaveformPath(raw) ||
    raw.startsWith('icloud-song:') ||
    isQqOnlineTrackPath(raw) ||
    isQqPendingPath(raw)
  )
    return ''
  return `frkb-preview://local/?path=${encodeURIComponent(raw)}`
}

export function shouldSkipPcmWaveformPreview(filePath: string) {
  const raw = (filePath || '').trim()
  return (
    raw.startsWith('blob:') ||
    isIcloudPlaybackUrl(raw) ||
    isIcloudWaveformPath(raw) ||
    raw.startsWith('icloud-song:') ||
    isQqVirtualTrackPath(raw)
  )
}

/** Resident tracks return a ticket immediately; evicted tracks wait on the existing prepare-play path. */
export async function resolveWaveformPreviewPlayUrl(
  song: ISongInfo | undefined,
  filePath: string,
  signal?: AbortSignal
): Promise<string | null> {
  const path = (filePath || song?.filePath || '').trim()
  if (!path) return null
  if (isQqOnlineTrackPath(path)) {
    if (!song?.qqMusicOrigin) return null
    const { prepareQqTrack } = await import('./qqMusic')
    return (await prepareQqTrack(song)).filePath || null
  }
  if (isIcloudPlaybackUrl(path)) return path
  if (!isIcloudWaveformPreviewSource(song, path)) return path
  if (!song?.icloudOrigin) return null
  const ready = await prepareCloudPlayback(song, 'browser', signal)
  const url = ready?.filePath?.trim() || ''
  return isIcloudPlaybackUrl(url) ? url : null
}
