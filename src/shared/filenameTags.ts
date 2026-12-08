import type { FileRevision } from './metadataVersionReview'

export type FilenameTag = 'artist' | 'title'
export type FilenameTagPreview = {
  fileName: string
  revision: FileRevision
  artist: string
  title: string
}

export function parseFilenameTags(fileName: string): Record<FilenameTag, string> | null {
  const stem = fileName.replace(/\.[^.]+$/, '').trim()
  const parts = stem.split(/\s+-\s+/)
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) return null
  return { artist: parts[0].trim(), title: parts[1].trim() }
}
