import { access, stat } from 'node:fs/promises'
import { mainFilePathKey } from '../../filePathComparison'
import { resolveBundledFfprobePath } from '../audioTimeBasisOffset'
import { probeAudioTimeBasisOffsetMs } from '../audioTimeBasisOffsetProbe'
import { normalizeSongHotCues } from '../../../shared/hotCues'
import { normalizeSongMemoryCues } from '../../../shared/memoryCues'
import { decodeCueAudition } from './cueAudition'
import type { CueAuditionRequest, CueSet } from '../../../shared/duplicateCueMerge'
import { randomUUID } from 'node:crypto'
import {
  cuePreviewBlocked,
  planDuplicateCues,
  type CueChoices,
  type CuePreview
} from '../../../shared/duplicateCueMerge'
import type { LibraryTrack } from './libraryTracks'
import { alignedCueTimelines, decodeCueTimeline } from './cueTimeline'
import { readDuplicateCues, writeDuplicateCues } from './duplicateCueStore'

type Review = {
  tracks: LibraryTrack[]
  bases: Map<string, number>
  preview: CuePreview
  stamps: string[]
  original: (CueSet | null)[]
}
const reviews = new Map<string, Review>()
export const clearDuplicateCueReviews = () => reviews.clear()

async function stamp(track: LibraryTrack) {
  const s = await stat(track.absFilePath)
  if (!s.isFile() || s.size !== track.size || Math.abs(s.mtimeMs - track.mtimeMs) > 1)
    throw Error('duplicate-file-changed')
  return [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/')
}

async function timeBasis(filePath: string) {
  const probe = resolveBundledFfprobePath()
  await access(probe)
  const result = await probeAudioTimeBasisOffsetMs(probe, filePath)
  if (result.error) throw Error('unknown-cue-time-basis')
  return result.offsetMs / 1000
}

// FRKB-authored cues use the deck timeline. Imported rekordbox cues already use audio time.
export function translateCueTimeBasis(cues: CueSet, from: number, to: number): CueSet {
  if (from === to) return cues
  const move = <T extends CueSet['memoryCues'][number]>(cue: T) => {
    if (cue.source?.toLowerCase() === 'rekordbox') return cue
    const convert = (sec: number) => Math.max(0, sec - from) + to
    return {
      ...cue,
      sec: convert(cue.sec),
      loopEndSec: cue.loopEndSec === undefined ? undefined : convert(cue.loopEndSec)
    }
  }
  const hotCues = normalizeSongHotCues(cues.hotCues.map(move))
  const memoryCues = normalizeSongMemoryCues(cues.memoryCues.map(move))
  if (
    memoryCues.length !== cues.memoryCues.length ||
    [...hotCues, ...memoryCues].filter((c) => c.isLoop).length !==
      [...cues.hotCues, ...cues.memoryCues].filter((c) => c.isLoop).length
  )
    throw Error('cue-time-collision')
  return { hotCues, memoryCues }
}

export async function previewDuplicateCues(
  groupId: string,
  tracks: LibraryTrack[]
): Promise<CuePreview> {
  const stamps = await Promise.all(tracks.map(stamp))
  const members = tracks.map((t) => ({
    filePath: t.absFilePath,
    fileName: t.fileName,
    cues: readDuplicateCues(t)
  }))
  const preview = { groupId, token: randomUUID(), members, aligned: true }
  const original = members.map((m) => m.cues)
  const bases = new Map<string, number>()
  const keeper = members[0]
  let keeperBasis: number | undefined
  let reference: Buffer | undefined
  for (const member of members.slice(1)) {
    if (!member.cues || !keeper.cues) continue
    try {
      if (
        [...member.cues.hotCues, ...member.cues.memoryCues].some(
          (c) => c.source?.toLowerCase() !== 'rekordbox'
        )
      ) {
        keeperBasis ??= await timeBasis(keeper.filePath)
        member.cues = translateCueTimeBasis(
          member.cues,
          await timeBasis(member.filePath),
          keeperBasis
        )
        bases.set(member.filePath, keeperBasis)
        bases.set(keeper.filePath, keeperBasis)
      }
      const plan = planDuplicateCues([keeper, member])
      if (!(plan.conflicts.length || plan.additions.length)) continue
      reference ??= await decodeCueTimeline(keeper.filePath)
      if (alignedCueTimelines(reference, await decodeCueTimeline(member.filePath))) continue
    } catch {
      /* A failed decode requires manual review. */
    }
    preview.aligned = false
    break
  }
  reviews.set(groupId, { preview, stamps, original, tracks, bases })
  return preview
}

export async function applyDuplicateCueReview(
  groupId: string,
  token: string,
  tracks: LibraryTrack[],
  choices: CueChoices,
  discard: boolean,
  current: () => boolean
) {
  const review = reviews.get(groupId)
  if (!review || review.preview.token !== token) throw Error('stale-cue-preview')
  reviews.delete(groupId)
  const { preview, stamps } = review
  const verifyFile = async (track: LibraryTrack, index: number) => {
    if ((await stamp(track)) !== stamps[index] || !current()) throw Error('duplicate-file-changed')
  }
  const verifyCues = (track: LibraryTrack, index: number) => {
    if (
      mainFilePathKey(track.absFilePath) !== mainFilePathKey(preview.members[index]?.filePath) ||
      JSON.stringify(readDuplicateCues(track)) !== JSON.stringify(review.original[index])
    )
      throw Error('stale-cue-preview')
  }
  await Promise.all(tracks.map(verifyFile))
  tracks.forEach(verifyCues)
  if (tracks.length !== preview.members.length || !current()) throw Error('stale-cue-preview')
  const plan = planDuplicateCues(preview.members, choices)
  if (discard && !cuePreviewBlocked(preview)) throw Error('invalid-cue-decision')
  if (!discard) {
    if (cuePreviewBlocked(preview) || plan.unresolved) throw Error('unresolved-cue-merge')
    if (JSON.stringify(plan.cues) !== JSON.stringify(preview.members[0].cues)) {
      writeDuplicateCues(tracks[0], plan.cues, () => tracks.forEach(verifyCues))
      review.original[0] = plan.cues
    }
  }
  return async (track: LibraryTrack) => {
    const index = tracks.indexOf(track)
    await Promise.all([verifyFile(tracks[0], 0), verifyFile(track, index)])
    verifyCues(tracks[0], 0)
    verifyCues(track, index)
  }
}

export async function readCueAudition({ groupId, token, point, onKeeper }: CueAuditionRequest) {
  const review = reviews.get(groupId)
  if (
    !review ||
    review.preview.token !== token ||
    !point ||
    (point.kind !== 'hotCues' && point.kind !== 'memoryCues') ||
    !Number.isInteger(point.member) ||
    !Number.isInteger(point.index) ||
    typeof onKeeper !== 'boolean'
  )
    throw Error('invalid-cue-audition')
  const source = review.preview.members[point.member]
  const cue = source?.cues?.[point.kind][point.index]
  if (!cue || (onKeeper && !review.preview.aligned)) throw Error('invalid-cue-audition')
  const target = onKeeper ? 0 : point.member
  if (
    (await stamp(review.tracks[target])) !== review.stamps[target] ||
    (target !== point.member &&
      (await stamp(review.tracks[point.member])) !== review.stamps[point.member])
  )
    throw Error('duplicate-file-changed')
  const basis =
    cue.source?.toLowerCase() === 'rekordbox'
      ? 0
      : (review.bases.get(source.filePath) ?? (await timeBasis(source.filePath)))
  const clip = await decodeCueAudition(
    review.tracks[target].absFilePath,
    Math.max(0, cue.sec - basis),
    cue.loopEndSec === undefined ? undefined : Math.max(0, cue.loopEndSec - basis)
  )
  if (
    reviews.get(groupId) !== review ||
    (await stamp(review.tracks[target])) !== review.stamps[target]
  )
    throw Error('stale-cue-preview')
  return clip
}
