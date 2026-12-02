import type { PlayerTag } from './playerTags'

export type CommentTagTrack = { filePath: string; hash: string; terms: string[] }
export type CommentTagPreview = {
  tracks: CommentTagTrack[]
  tags: PlayerTag[]
  unreadable: string[]
}
export type CommentTagMapping = { term: string; tagId: string | null }

// Accept adjacent hashtags and full-width ＃, but ignore URL fragments and musical keys like C#.
export function extractCommentTags(comment: string): string[] {
  const terms = new Set<string>()
  const text = comment.normalize('NFC').replace(/(?:https?:\/\/|www\.)\S+/giu, ' ')
  const hashtags = /[#＃]([\p{L}\p{M}\p{N}_]+(?:-[\p{L}\p{M}\p{N}_]+)*)/gu
  let previousEnd = -1
  for (const match of text.matchAll(hashtags)) {
    const index = match.index
    if (
      index !== previousEnd &&
      index > 0 &&
      /[\p{L}\p{M}\p{N}_/]$/u.test(text.slice(Math.max(0, index - 2), index))
    )
      continue
    previousEnd = index + match[0].length
    if (match[1].length <= 64) terms.add(match[1])
  }
  return [...terms]
}

export function countCommentTags(tracks: CommentTagTrack[]) {
  const counts = new Map<string, number>()
  for (const track of tracks) {
    for (const term of new Set(track.terms)) counts.set(term, (counts.get(term) ?? 0) + 1)
  }
  return [...counts].sort(([a, ac], [b, bc]) => bc - ac || a.localeCompare(b))
}
