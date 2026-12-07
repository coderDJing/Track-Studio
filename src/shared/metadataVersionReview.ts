import type {
  IMusicBrainzMatch,
  IMusicBrainzSuggestion,
  ITrackMetadataDetail
} from '../types/globals'

export const reviewFields = [
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'genre',
  'label',
  'catalogNumber',
  'isrc',
  'trackNo',
  'trackTotal',
  'discNo',
  'discTotal',
  'coverDataUrl'
] as const satisfies readonly (keyof IMusicBrainzSuggestion)[]

export type ReviewField = (typeof reviewFields)[number]
export type FileRevision = { size: number; mtimeMs: number }
export type MetadataVersionReview = {
  local: IMusicBrainzSuggestion
  candidate: IMusicBrainzSuggestion
  localTitle: string
  candidateTitle: string
  localVersion: string
  candidateVersion: string
  localDuration?: number
  candidateDuration?: number
  revision: FileRevision
}

function versionsOf(title = '') {
  const suffix =
    /\b(extended(?:\s+(?:mix|edit|version))?|radio\s+(?:mix|edit|version)|original\s+(?:mix|version)|instrumental(?:\s+(?:mix|version))?|vocal\s+(?:mix|version)|club\s+(?:mix|edit)|clean(?:\s+(?:edit|version))?|explicit(?:\s+version)?|(?:[\p{L}\d][\p{L}\d '&.-]*\s+)?remix)$/iu
  const parts = [...title.matchAll(/[(\[]([^()[\]]+)[)\]]/g)].map((m) => m[1].trim())
  const tail =
    title
      .split(/\s+[-–—]\s+/)
      .pop()
      ?.trim() || ''
  if (!/[()[\]]/.test(tail)) parts.push(tail)
  const versions: Array<{ text: string; group: string }> = []
  for (const part of parts) {
    const text = part.match(suffix)?.[1]
    if (!text) continue
    if (part === title && text !== title && !/\s(?:mix|edit|version)$/i.test(text)) continue
    const key = text.toLowerCase().replace(/\s+/g, ' ')
    versions.push({ text, group: key.endsWith('remix') ? key : key.split(' ')[0] })
  }
  return versions
}

export function planVersionReview(
  detail: ITrackMetadataDetail,
  suggestion: IMusicBrainzSuggestion,
  match: IMusicBrainzMatch,
  revision: FileRevision
) {
  const tagged = versionsOf(detail.title)
  const localTitle = tagged.length ? detail.title! : detail.fileName
  const localVersions = tagged.length ? tagged : versionsOf(localTitle)
  if (!localVersions.length) return {}
  const proposed = versionsOf(suggestion.title)
  const candidateTitle = [
    proposed.length ? suggestion.title : match.title || suggestion.title,
    match.disambiguation && versionsOf(match.disambiguation).length
      ? '(' + match.disambiguation + ')'
      : ''
  ]
    .filter(Boolean)
    .join(' ')
  const candidateVersions = versionsOf(candidateTitle)
  const exclusiveGroups = [
    ['extended', 'radio'],
    ['clean', 'explicit'],
    ['instrumental', 'vocal']
  ]
  function conflict(left: string, right: string) {
    if (left === right) return false
    if (exclusiveGroups.some((group) => group.includes(left) && group.includes(right))) return true
    if (left === 'original') return right.endsWith('remix')
    if (right === 'original') return left.endsWith('remix')
    return left.endsWith(' remix') && right.endsWith(' remix')
  }
  const differences = localVersions.flatMap((local) =>
    candidateVersions
      .filter((candidate) => conflict(local.group, candidate.group))
      .map((candidate) => ({ local, candidate }))
  )
  const first = differences[0]
  if (!first) {
    if (
      localVersions.some(
        (local) => !candidateVersions.some((candidate) => local.group === candidate.group)
      )
    ) {
      return { fillEmptyOnly: true }
    }
    return {
      preserveTitle: localVersions.some(
        (local) => !proposed.some((candidate) => candidate.group === local.group)
      )
    }
  }
  const local: IMusicBrainzSuggestion = {}
  for (const key of reviewFields) {
    const value = key === 'coverDataUrl' ? detail.cover?.dataUrl : detail[key]
    if (value != null) Object.assign(local, { [key]: value })
  }
  const review: MetadataVersionReview = {
    local,
    candidate: suggestion,
    localTitle,
    candidateTitle,
    localVersion: first.local.text,
    candidateVersion: first.candidate.text,
    localDuration: detail.durationSeconds,
    candidateDuration: match.durationSeconds,
    revision
  }
  return { review }
}

export function isEmptyTag(value: unknown) {
  return value == null || (typeof value === 'string' && !value.trim())
}

export function changedReviewFields(review: MetadataVersionReview) {
  return reviewFields.filter(
    (key) => !isEmptyTag(review.candidate[key]) && review.candidate[key] !== review.local[key]
  )
}
