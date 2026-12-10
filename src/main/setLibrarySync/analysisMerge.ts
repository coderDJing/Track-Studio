import { createHash } from 'node:crypto'
import {
  sameSetValue,
  stableSetJson,
  type SetSyncAsset,
  type SetSyncResolution
} from '../../shared/setLibrarySync'
import { HOT_CUE_SLOT_COUNT, areSongHotCuesEqual } from '../../shared/hotCues'

type Data = Record<string, unknown>
type Cue = Data & { slot: number; sec: number }
type Difference = { field: string; local: unknown; cloud: unknown }
export type AnalysisBaseline = {
  setSyncHotCueEdit?: string
  otherHash: string
  hotCues?: Cue[]
  memoryCues?: Array<Data & { sec: number }>
}

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

export function readAnalysis(bytes: Buffer, asset: SetSyncAsset): Data {
  if (bytes.length !== asset.size || digest(bytes) !== asset.sha256)
    throw new Error('SET_SYNC_HASH_MISMATCH')
  const data: unknown = JSON.parse(bytes.toString('utf8'))
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('SET_SYNC_INVALID_ANALYSIS')
  return data as Data
}

function split(data: Data) {
  const { hotCues, memoryCues, setSyncHotCueEdit, ...other } = data
  if (
    hotCues != null &&
    (!Array.isArray(hotCues) ||
      !hotCues.every(
        (c) =>
          c &&
          Number.isInteger(c.slot) &&
          c.slot >= 0 &&
          c.slot < HOT_CUE_SLOT_COUNT &&
          Number.isFinite(c.sec)
      ) ||
      new Set(hotCues.map((c) => c.slot)).size !== hotCues.length)
  )
    throw new Error('SET_SYNC_INVALID_ANALYSIS')
  if (
    memoryCues != null &&
    (!Array.isArray(memoryCues) || !memoryCues.every((c) => c && Number.isFinite(c.sec)))
  )
    throw new Error('SET_SYNC_INVALID_ANALYSIS')
  return {
    other,
    setSyncHotCueEdit: typeof setSyncHotCueEdit === 'string' ? setSyncHotCueEdit : undefined,
    hotCues: (hotCues ?? undefined) as Cue[] | undefined,
    memoryCues: (memoryCues ?? undefined) as AnalysisBaseline['memoryCues']
  }
}

export function analysisBaseline(data: Data): AnalysisBaseline {
  const { other, hotCues, memoryCues, setSyncHotCueEdit } = split(data)
  return { otherHash: digest(stableSetJson(other)), hotCues, memoryCues, setSyncHotCueEdit }
}

export function mergeSetAnalysis(
  base: AnalysisBaseline,
  local: Data,
  cloud: Data,
  choice: (field: string) => SetSyncResolution = () => 'cloud'
) {
  const left = split(local)
  const right = split(cloud)
  const conflicts: Difference[] = []
  function pick<T>(
    field: string,
    previous: T,
    ours: T,
    theirs: T,
    force = false,
    equal: (a: T, b: T) => boolean = sameSetValue
  ): T {
    if (equal(ours, theirs)) return theirs
    if (!force && equal(previous, ours)) return theirs
    if (!force && equal(previous, theirs)) return ours
    conflicts.push({ field, local: ours, cloud: theirs })
    return choice(field) === 'local' ? ours : theirs
  }
  // Keep grid-dependent analysis together. A Cue decision must never select a different grid.
  const oursHash = digest(stableSetJson(left.other))
  const theirsHash = digest(stableSetJson(right.other))
  const data: Data = {
    ...(pick('analysis', base.otherHash, oursHash, theirsHash) === oursHash
      ? left.other
      : right.other)
  }
  const memories = pick(
    'memoryCues',
    base.memoryCues,
    left.memoryCues ?? base.memoryCues,
    right.memoryCues ?? base.memoryCues
  )
  if (memories !== undefined) data.memoryCues = memories
  const ours = left.hotCues ?? base.hotCues
  const theirs = right.hotCues ?? base.hotCues
  const replaced = (marker: string | undefined) =>
    !!marker && marker !== 'slots' && marker !== base.setSyncHotCueEdit
  const leftReplaced = replaced(left.setSyncHotCueEdit)
  const rightReplaced = replaced(right.setSyncHotCueEdit)
  const marker = rightReplaced
    ? right.setSyncHotCueEdit
    : leftReplaced
      ? left.setSyncHotCueEdit
      : (base.setSyncHotCueEdit ?? right.setSyncHotCueEdit ?? left.setSyncHotCueEdit)
  if (marker) data.setSyncHotCueEdit = marker
  const samePad = (a: Cue | undefined, b: Cue | undefined) =>
    areSongHotCuesEqual(a ? [a] : [], b ? [b] : [])
  if (ours || theirs) {
    const cues: Cue[] = []
    for (let slot = 0; slot < HOT_CUE_SLOT_COUNT; slot++) {
      const before = base.hotCues?.find((c) => c.slot === slot)
      const l = ours?.find((c) => c.slot === slot)
      const r = theirs?.find((c) => c.slot === slot)
      const clearAgainstAddition =
        !!base.hotCues?.length &&
        !before &&
        ((!left.setSyncHotCueEdit && ours?.length === 0 && !!r) ||
          (!right.setSyncHotCueEdit && theirs?.length === 0 && !!l))
      const overlap =
        clearAgainstAddition ||
        (leftReplaced && (rightReplaced || !samePad(before, r))) ||
        (rightReplaced && !samePad(before, l))
      const cue = pick('hotCue.' + slot, before, l, r, overlap, samePad)
      if (cue) cues.push(cue)
    }
    data.hotCues = cues
  }
  return { data, conflicts }
}
