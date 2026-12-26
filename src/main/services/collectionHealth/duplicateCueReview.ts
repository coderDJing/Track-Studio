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
  cueAudioPosition,
  cuePreviewBlocked,
  planDuplicateCues,
  type CueChoices,
  type CueMember,
  type CuePreview
} from '../../../shared/duplicateCueMerge'
import type { LibraryTrack } from './libraryTracks'
import { decodeCueTimeline, measureCueShiftMs, timelineSeconds } from './cueTimeline'
import { readDuplicateCues, writeDuplicateCues } from './duplicateCueStore'
import { fileRevision, sameFileRevision } from '../trackFileRevision'
import type { TrackMetadataRevision } from '../../../shared/trackMetadataEdit'

type Review = {
  tracks: LibraryTrack[]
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

class CueRangeError extends Error {}

// FRKB-authored cues use the deck timeline. Imported rekordbox cues already use audio time.
// Translate both kinds through decoded audio, adding the measured offset exactly once.
export function translateCueTimeBasis(
  cues: CueSet,
  from: number,
  to: number,
  shiftMs = 0,
  sourceDuration = Infinity,
  targetDuration = Infinity
): CueSet {
  const move = <T extends CueSet['memoryCues'][number]>(cue: T) => {
    const audioTime = cue.source?.toLowerCase() === 'rekordbox'
    const sourceBase = audioTime ? 0 : from
    const targetBase = audioTime ? 0 : to
    const convert = (sec: number, end = false) => {
      const original = Math.max(0, sec - sourceBase)
      const moved = original + shiftMs / 1000
      const target =
        !shiftMs && sourceBase === targetBase ? sec : Number((moved + targetBase).toFixed(3))
      const outside = (time: number, duration: number) =>
        time < -1e-8 || (end ? time > duration + 1e-8 : time >= duration)
      if (
        outside(original, sourceDuration) ||
        outside(moved, targetDuration) ||
        outside(Math.max(0, target - targetBase), targetDuration)
      )
        throw new CueRangeError()
      return target
    }
    return {
      ...cue,
      sec: convert(cue.sec),
      loopEndSec: cue.loopEndSec === undefined ? undefined : convert(cue.loopEndSec, true)
    }
  }
  // Keep original indices for source audition, even if the two time bases
  // change the relative ordering of imported and native Memory Cues.
  const mapped = { hotCues: cues.hotCues.map(move), memoryCues: cues.memoryCues.map(move) }
  const hotCues = normalizeSongHotCues(mapped.hotCues)
  const memoryCues = normalizeSongMemoryCues(mapped.memoryCues)
  if (
    hotCues.length !== cues.hotCues.length ||
    memoryCues.length !== cues.memoryCues.length ||
    [...hotCues, ...memoryCues].filter((c) => c.isLoop).length !==
      [...cues.hotCues, ...cues.memoryCues].filter((c) => c.isLoop).length
  )
    throw new CueRangeError('cue-time-collision')
  return mapped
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
  const members: CueMember[] = tracks.map((t) => ({
    filePath: t.absFilePath,
    fileName: t.fileName,
    cues: readDuplicateCues(t)
  }))
  const preview = { groupId, token: randomUUID(), members, aligned: true }
  const original = members.map((m) => m.cues)
  const keeper = members[0]
  const usesDeckTime = (cues: CueSet) =>
    [...cues.hotCues, ...cues.memoryCues].some((c) => c.source?.toLowerCase() !== 'rekordbox')
  let reference: Buffer | undefined
  for (const member of members.slice(1)) {
    ensureCurrent()
    if (
      !member.cues ||
      !keeper.cues ||
      !(member.cues.hotCues.length || member.cues.memoryCues.length)
    )
      continue
    try {
      // Identical numbers in two files do not guarantee the same musical position.
      reference ??= await decodeCueTimeline(keeper.filePath)
      ensureCurrent()
      const copy = await decodeCueTimeline(member.filePath)
      ensureCurrent()
      const shiftMs = await measureCueShiftMs(reference, copy)
      if (shiftMs === null) {
        member.alignmentError = 'uncertain'
        preview.aligned = false
        continue
      }
      const nativeCopy = usesDeckTime(member.cues)
      if (nativeCopy || usesDeckTime(keeper.cues)) {
        keeper.timeBasisSec ??= await timeBasis(keeper.filePath)
      }
      if (nativeCopy) member.timeBasisSec = await timeBasis(member.filePath)
      const sourceBasis = member.timeBasisSec ?? 0
      const keeperBasis = keeper.timeBasisSec ?? 0
      const mapped = translateCueTimeBasis(
        member.cues,
        sourceBasis,
        keeperBasis,
        shiftMs,
        timelineSeconds(copy),
        timelineSeconds(reference)
      )
      if (shiftMs) member.shiftMs = shiftMs
      if (shiftMs || keeperBasis !== sourceBasis) member.originalCues = member.cues
      member.cues = mapped
    } catch (error) {
      ensureCurrent()
      member.alignmentError = error instanceof CueRangeError ? 'outOfRange' : 'unreadable'
      preview.aligned = false
    }
  }
  await Promise.all(tracks.map((track, index) => verifyFile(track, stamps[index])))
  tracks.forEach((track, index) => verifyCues(track, original[index]))
  return { preview, stamps, original, tracks, current }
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
  const cues = onKeeper ? source?.cues : review.original[point.member]
  const cue = cues?.[point.kind][point.index]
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
  const targetPath = review.tracks[target].absFilePath
  const basis =
    cue.source?.toLowerCase() === 'rekordbox'
      ? 0
      : (review.preview.members[target].timeBasisSec ?? (await timeBasis(targetPath)))
  const { sec, loopEndSec } = cueAudioPosition(cue, basis)
  const clip = await decodeCueAudition(targetPath, sec, loopEndSec)
  await verifyAudition()
  return clip
}
