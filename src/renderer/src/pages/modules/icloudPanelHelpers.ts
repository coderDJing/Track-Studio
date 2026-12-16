import type { IcloudEntry, IcloudSongMetadata } from '@shared/icloudLibrary'
import type { IcloudAnalysisRow } from '@renderer/utils/icloudAnalysisRows'
import type { ISongInfo } from 'src/types/globals'

const KNOWN_ICLOUD_ERROR_KEYS = new Set([
  'boundary',
  'download',
  'invalid',
  'busy',
  'tooMany',
  'unsupported',
  'unavailable',
  'space',
  'permission',
  'timeout',
  'playback',
  'failed',
  'destination',
  'offline',
  'cancelled',
  'downloadFailed',
  'nativeUnavailable',
  'uploading',
  'notUploaded',
  'pinned',
  'playing',
  'notCloud',
  'playbackMode'
])

export const logicalIcloudRelative = (relative: string) =>
  relative.replace(/(^|\/)\.([^/]+)\.icloud$/, '$1$2')

export const icloudEntryKey = (entry: IcloudEntry) =>
  `icloud-song:${logicalIcloudRelative(entry.relativePath)}`

export const resolveIcloudErrorKey = (
  code: string,
  options?: { folderContext?: boolean }
): string => {
  if (!code) return 'icloud.errors.failed'
  if (code.startsWith('tracks.') || code.startsWith('icloud.')) return code
  if (options?.folderContext && code === 'download') return 'icloud.folderNotLocal'
  if (KNOWN_ICLOUD_ERROR_KEYS.has(code)) return `icloud.errors.${code}`
  return 'icloud.errors.failed'
}

export const buildIcloudSongInfo = (
  entry: IcloudEntry,
  metadata: IcloudSongMetadata | undefined,
  analysis: IcloudAnalysisRow | undefined,
  rootToken: string
): ISongInfo => {
  const key = icloudEntryKey(entry)
  const relative = logicalIcloudRelative(entry.relativePath)
  return {
    filePath: key,
    fileName: entry.name,
    title: metadata?.title || entry.name.replace(/\.[^.]+$/, ''),
    fileFormat: entry.name.split('.').pop() || '',
    cover: null,
    artist: metadata?.artist,
    album: metadata?.album,
    duration: metadata?.duration || '',
    bpm: analysis?.bpm ?? metadata?.bpm,
    key: analysis?.key || metadata?.key,
    ...(analysis?.beatGridMap ? { beatGridMap: analysis.beatGridMap } : {}),
    comment: metadata?.comment,
    genre: metadata?.genre,
    label: metadata?.label,
    bitrate: metadata?.bitrate,
    container: metadata?.container,
    icloudOrigin: {
      localFilePath: analysis?.localFilePath,
      relativePath: relative,
      rootToken,
      key
    }
  } as ISongInfo
}

export const isIcloudInteractiveKeyTarget = (target: EventTarget | null): boolean => {
  if (!target) return false
  if (typeof HTMLInputElement !== 'undefined' && target instanceof HTMLInputElement) return true
  if (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement)
    return true
  if (typeof HTMLSelectElement !== 'undefined' && target instanceof HTMLSelectElement) return true
  if (typeof HTMLButtonElement !== 'undefined' && target instanceof HTMLButtonElement) return true
  if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) {
    if (typeof target.closest === 'function') {
      return Boolean(
        target.closest(
          'button, summary, [role="columnheader"], input, textarea, select, [contenteditable]:not([contenteditable="false"])'
        )
      )
    }
    const tag =
      (target as { tagName?: string }).tagName?.toLowerCase() ||
      (target as { type?: string }).type?.toLowerCase()
    if (tag && ['button', 'summary', 'input', 'textarea', 'select'].includes(tag)) return true
  }
  return false
}
