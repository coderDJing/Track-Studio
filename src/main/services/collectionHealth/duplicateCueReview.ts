import { access, lstat } from 'node:fs/promises'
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
import { fileRevision, sameFileRevision } from '../trackFileRevision'
import type { TrackMetadataRevision } from '../../../shared/trackMetadataEdit'

type Review = {
  tracks: LibraryTrack[]
  bases: Map<string, number>
  preview: CuePreview
  stamps: TrackMetadataRevision[]
  original: (CueSet | null)[]
  current: () => boolean
}
const reviews = new Map<string, { review?: Review }>()
export const clearDuplicateCueReviews = () => reviews.clear()

async function readFileStat(track: LibraryTrack) {
  const s = await lstat(track.absFilePath)
  if (!s.isFile() || s.size !== track.size || Math.abs(s.mtimeMs - track.mtimeMs) > 1)
    throw Error('duplicate-file-changed')
  return s
}

async function verifyFile(track: LibraryTrack, revision: TrackMetadataRevision) {
  const stat = await readFileStat(track)
  if (!sameFileRevision(stat, revision)) throw Error('duplicate-file-changed')
  return stat
}

function verifyCues(track: LibraryTrack, cues: CueSet | null) {
  if (JSON.stringify(readDuplicateCues(track)) !== JSON.stringify(cues))
    throw Error('stale-cue-preview')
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
  tracks: LibraryTrack[],
  current = () => true
): Promise<CuePreview> {
  const slot: { review?: Review } = {}
  reviews.set(groupId, slot)
  const ensureCurrent = () => {
    if (reviews.get(groupId) !== slot || !current()) throw Error('stale-cue-preview')
  }
  try {
    const review = await buildCueReview(groupId, tracks, ensureCurrent, current)
    ensureCurrent()
    slot.review = review
    return review.preview
  } finally {
    if (!slot.review && reviews.get(groupId) === slot) reviews.delete(groupId)
  }
}

async function buildCueReview(
  groupId: string,
  tracks: LibraryTrack[],
  ensureCurrent: () => void,
  current: () => boolean
): Promise<Review> {
  const stamps = await Promise.all(
    tracks.map(async (track) => fileRevision(await readFileStat(track)))
  )
  ensureCurrent()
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
    ensureCurrent()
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
  await Promise.all(tracks.map((track, index) => verifyFile(track, stamps[index])))
  tracks.forEach((track, index) => verifyCues(track, original[index]))
  return { preview, stamps, original, tracks, bases, current }
}

export async function applyDuplicateCueReview(
  groupId: string,
  token: string,
  tracks: LibraryTrack[],
  choices: CueChoices,
  discard: boolean,
  current: () => boolean
) {
  const review = reviews.get(groupId)?.review
  if (!review || review.preview.token !== token || !review.current())
    throw Error('stale-cue-preview')
  reviews.delete(groupId)
  const { preview, stamps } = review
  if (
    tracks.length !== preview.members.length ||
    tracks.some(
      (track, index) =>
        mainFilePathKey(track.absFilePath) !== mainFilePathKey(preview.members[index].filePath)
    )
  ) {
    throw Error('stale-cue-preview')
  }
  const ensureCurrent = () => {
    if (!current() || !review.current()) throw Error('stale-cue-preview')
  }
  const verifyGroupCues = () => {
    ensureCurrent()
    tracks.forEach((track, index) => verifyCues(track, review.original[index]))
  }
  await Promise.all(tracks.map((track, index) => verifyFile(track, stamps[index])))
  verifyGroupCues()
  const plan = planDuplicateCues(preview.members, choices)
  if (discard && !cuePreviewBlocked(preview)) throw Error('invalid-cue-decision')
  if (!discard) {
    if (cuePreviewBlocked(preview) || plan.unresolved) throw Error('unresolved-cue-merge')
    if (JSON.stringify(plan.cues) !== JSON.stringify(preview.members[0].cues)) {
      writeDuplicateCues(tracks[0], plan.cues, verifyGroupCues)
      review.original[0] = plan.cues
    }
  }
  return async (track: LibraryTrack) => {
    const index = tracks.indexOf(track)
    if (index < 1) throw Error('stale-cue-preview')
    const [, stat] = await Promise.all([
      verifyFile(tracks[0], stamps[0]),
      verifyFile(track, stamps[index])
    ])
    const verifyRemainingCues = () => {
      ensureCurrent()
      verifyCues(tracks[0], review.original[0])
      verifyCues(track, review.original[index])
    }
    verifyRemainingCues()
    const beforeUnlink = async () => {
      await verifyFile(tracks[0], stamps[0])
      verifyRemainingCues()
    }
    return { stat, beforeUnlink }
  }
}

export async function readCueAudition(request?: CueAuditionRequest) {
  if (!request) throw Error('invalid-cue-audition')
  const { groupId, token, point, onKeeper } = request
  const review = reviews.get(groupId)?.review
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
  const contributors = target === point.member ? [target] : [target, point.member]
  const verifyAudition = async () => {
    await Promise.all(contributors.map((i) => verifyFile(review.tracks[i], review.stamps[i])))
    if (reviews.get(groupId)?.review !== review || !review.current())
      throw Error('stale-cue-preview')
    for (const i of contributors) verifyCues(review.tracks[i], review.original[i])
  }
  await verifyAudition()
  const basis =
    cue.source?.toLowerCase() === 'rekordbox'
      ? 0
      : (review.bases.get(source.filePath) ?? (await timeBasis(source.filePath)))
  const clip = await decodeCueAudition(
    review.tracks[target].absFilePath,
    Math.max(0, cue.sec - basis),
    cue.loopEndSec === undefined ? undefined : Math.max(0, cue.loopEndSec - basis)
  )
  await verifyAudition()
  return clip
}
