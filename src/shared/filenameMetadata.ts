import type { IMusicBrainzSearchPayload } from '../types/globals'
import {
  fieldPairs,
  fileFields,
  normalize,
  readLeadingTrackNo,
  stripNumber,
  withoutExt
} from './pastedSetIdentity'

export interface FilenameMetadataInput {
  filePath?: string
  fileName?: string
  fileExtension?: string
  title?: string | null
  artist?: string | null
  album?: string | null
  trackNo?: number | null
  durationSeconds?: number
}

export interface FilenameFieldSource {
  title: boolean
  artist: boolean
  trackNo: boolean
}

export interface ResolvedFilenameMetadata {
  title?: string
  artist?: string
  trackNo?: number
  fromFilename: FilenameFieldSource
  /** 文件名没有拆出艺人和标题，只是去掉了扩展名。 */
  filenameTitleIsStemOnly: boolean
}

const clean = (value?: string | null) => {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return trimmed
}

const same = (left: string, right: string) =>
  left.normalize('NFKC').trim() === right.normalize('NFKC').trim()

const positiveTrackNo = (value?: number | null) =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined

function baseName(filePath: string) {
  const name = filePath.replace(/\\/g, '/').split('/').pop() || ''
  return name.trim()
}

function extensionOf(value?: string | null) {
  const text = clean(value)
  if (!text) return ''
  return text.startsWith('.') ? text : `.${text}`
}

export function filenameFromMetadata(input: FilenameMetadataInput) {
  const fromPath = input.filePath ? baseName(input.filePath) : ''
  if (fromPath) return fromPath
  const name = clean(input.fileName)
  const ext = extensionOf(input.fileExtension)
  if (!name) return ''
  if (ext && !name.toLowerCase().endsWith(ext.toLowerCase())) return `${name}${ext}`
  return name
}

function parseFilenameStem(stem: string) {
  const normalizedStem = stem.normalize('NFKC').trim()
  const trackNo = readLeadingTrackNo(normalizedStem)
  const body = stripNumber(normalizedStem).trim()
  const fields = fileFields(body, '')
  const artist = fields.artist.trim()
  const title = fields.title.trim()
  const hasPair = artist !== '' && title !== '' && title !== body
  return {
    trackNo,
    body,
    stem: normalizedStem,
    artist: hasPair ? artist : '',
    title: hasPair ? title : ''
  }
}

function isStructuredStem(stem: string) {
  const parsed = parseFilenameStem(stem)
  return !!parsed.trackNo || !!(parsed.artist && parsed.title)
}

/** 空标题，或标题其实是完整文件名 / 可拆分的文件名主干。 */
export function isFilenameFallbackTitle(title: string | null | undefined, base: string) {
  const value = clean(title)
  if (!value) return true
  if (!base) return false
  if (same(value, base)) return true
  const stem = withoutExt(base).normalize('NFKC').trim()
  const valueHasExt = /\.[a-z0-9]{2,5}$/i.test(value)
  if (valueHasExt && same(withoutExt(value).normalize('NFKC').trim(), stem)) return true
  return same(value, stem) && isStructuredStem(stem)
}

function artistAlignedWithTitle(
  body: string,
  rawTitle: string,
  parsedArtist: string,
  parsedTitle: string
) {
  const key = normalize(stripNumber(rawTitle))
  if (!key) return ''
  if (parsedArtist && parsedTitle && normalize(stripNumber(parsedTitle)) === key)
    return parsedArtist
  const reverse = fieldPairs(body).find(
    (pair) => normalize(stripNumber(pair.left)) === key && pair.right.trim()
  )
  return reverse ? reverse.right.trim() : ''
}

export function resolveFilenameMetadata(input: FilenameMetadataInput): ResolvedFilenameMetadata {
  const base = filenameFromMetadata(input)
  const parsed = parseFilenameStem(withoutExt(base))
  const rawTitle = clean(input.title)
  const rawArtist = clean(input.artist)
  const titleFallback = isFilenameFallbackTitle(rawTitle, base)
  const fromFilename: FilenameFieldSource = { title: false, artist: false, trackNo: false }
  let title = titleFallback ? '' : rawTitle
  let artist = rawArtist
  let filenameTitleIsStemOnly = false

  if (titleFallback && !rawArtist) {
    if (parsed.artist && parsed.title) {
      artist = parsed.artist
      title = parsed.title
      fromFilename.artist = true
      fromFilename.title = true
    } else if (parsed.trackNo && parsed.body && parsed.body !== parsed.stem) {
      title = parsed.body
      fromFilename.title = true
    } else if (parsed.body) {
      title = parsed.body
      fromFilename.title = true
      filenameTitleIsStemOnly = !parsed.trackNo
    }
  } else if (titleFallback && rawArtist) {
    const aligned = fileFields(parsed.body, rawArtist)
    const alignedTitle = aligned.title.trim()
    if (alignedTitle && alignedTitle !== parsed.body && alignedTitle !== parsed.stem) {
      title = alignedTitle
      fromFilename.title = true
    }
  } else if (!titleFallback && !rawArtist) {
    const guessed = artistAlignedWithTitle(parsed.body, rawTitle, parsed.artist, parsed.title)
    if (guessed) {
      artist = guessed
      fromFilename.artist = true
    }
  }

  let trackNo = positiveTrackNo(input.trackNo)
  if (!trackNo && parsed.trackNo) {
    trackNo = parsed.trackNo
    fromFilename.trackNo = true
  }

  return {
    title: title || undefined,
    artist: artist || undefined,
    trackNo,
    fromFilename,
    filenameTitleIsStemOnly
  }
}

export function buildMetadataSearchQuery(input: FilenameMetadataInput & { filePath: string }): {
  payload: IMusicBrainzSearchPayload | null
  resolved: ResolvedFilenameMetadata
} {
  const resolved = resolveFilenameMetadata(input)
  const durationSeconds =
    typeof input.durationSeconds === 'number' && input.durationSeconds > 0
      ? input.durationSeconds
      : undefined
  const albumTag = clean(input.album)
  const originalTitle = clean(input.title)
  let title = resolved.title
  const artist = resolved.artist
  // 只有专辑标签时，不要用无法拆分的文件名主干把专辑条件挤掉。
  if (resolved.filenameTitleIsStemOnly && !originalTitle && !artist && albumTag) title = undefined
  let album: string | undefined = albumTag || undefined
  if (title || artist) album = undefined
  if (!title && !artist && !album && durationSeconds === undefined) {
    return { payload: null, resolved }
  }
  return {
    payload: {
      filePath: input.filePath,
      title,
      artist,
      album,
      durationSeconds
    },
    resolved
  }
}
