import { createHash } from 'node:crypto'
import type { ISongInfo } from '../../types/globals'
import type { CueBatchPreview, CueBatchRequest } from '../../shared/cueBatch'
import {
  cuePair,
  isUneditedTemplateCue,
  sameCues,
  tagCueOwnership
} from '../../shared/cueOwnership'
import { generateCues } from '../../shared/cueGenerator'
import { resolveSongStructureTimeline } from '../../shared/songStructureTimeline'

// Metadata in the track list is rounded to whole seconds. On a downbeat this can
// move an end-relative point by a full bar or let a loop extend past the file.
export async function planCueBatchFromDisk(
  song: ISongInfo,
  identity: string,
  request: CueBatchRequest
) {
  const { durationSec } = resolveSongStructureTimeline({ song })
  if (
    durationSec > 0 ||
    (request.mode === 'skip' && (song.hotCues?.length || song.memoryCues?.length))
  )
    return planCueBatch(song, identity, request)
  const { parseFile } = await import('music-metadata')
  const { format } = await parseFile(song.filePath, { duration: true, skipCovers: true })
  if (!format.duration || !Number.isFinite(format.duration) || format.duration <= 0)
    throw new Error('Missing audio duration')
  return planCueBatch(song, identity, request, format.duration)
}

export function planCueBatch(
  song: ISongInfo,
  identity: string,
  request: CueBatchRequest,
  durationSec?: number
) {
  const { mode, template } = request
  const before = cuePair(song)
  const preview: CueBatchPreview = {
    status: 'unchanged',
    added: 0,
    removed: 0,
    fallback: 0,
    points: [],
    missing: [],
    reasons: []
  }
  if (mode === 'skip' && (before.hotCues.length || before.memoryCues.length)) {
    preview.reasons.push('occupied')
    return { preview, next: before }
  }
  const updating = mode === 'update'
  const updateMemory = updating && template.memory.some((r) => r.enabled)
  const hotCues = before.hotCues.filter(
    (c) => !updating || !template.hot[c.slot]?.enabled || !isUneditedTemplateCue(c)
  )
  const memoryCues = before.memoryCues.filter((c) => !updateMemory || !isUneditedTemplateCue(c))
  const generate = () => generateCues({ song, template, durationSec, hotCues, memoryCues })
  let result = generate()
  // A failed replacement can keep its old point at the proposed time of a
  // different pad. Reserve that time and repeat until no new pads are blocked.
  // Each iteration reserves at least one of the eight existing pads.
  const initial = result
  while (updating) {
    const blocked = before.hotCues.filter(
      (old) =>
        !result.hotCues.some((cue) => cue.slot === old.slot) &&
        result.hotCues.some((cue) => cue.sec === old.sec)
    )
    if (!blocked.length) break
    hotCues.push(...blocked)
    result = generate()
  }
  // Memory points have no pad or persistent rule ID. A partial replacement
  // cannot identify which older points to remove without losing another rule.
  const preserveMemory =
    memoryCues.length < before.memoryCues.length &&
    result.rows.some((row) => row.kind === 'memory' && row.status === 'skipped')
  if (preserveMemory) preview.memoryPreserved = true
  const rows = result.rows.filter(
    (r) => r.status === 'ready' && !(preserveMemory && r.kind === 'memory')
  )
  preview.reasons = [
    ...new Set([...initial.rows, ...result.rows].flatMap((r) => (r.reason ? [r.reason] : [])))
  ]
  preview.missing = [...new Set([...initial.missing, ...result.missing])]
  preview.fallback = rows.filter((r) => r.usedFallback).length
  preview.points = rows.flatMap((r) => {
    const cue = r.hotCue ?? r.memoryCue
    if (!cue) return []
    const name = r.hotCue ? String.fromCharCode(65 + r.hotCue.slot) : 'M'
    return [{ name, sec: cue.sec, end: cue.loopEndSec }]
  })
  if (!rows.length) {
    if (preview.missing.length) preview.status = 'missing'
    return { preview, next: before }
  }
  const next = tagCueOwnership(result)
  // An absent second Drop must not erase the previous points on that pad.
  for (const old of before.hotCues) {
    if (!next.hotCues.some((point) => point.slot === old.slot)) next.hotCues.push(old)
  }
  if (preserveMemory) next.memoryCues = before.memoryCues
  const merged = cuePair(next)
  if (sameCues(before, merged)) return { preview, next: before }
  const originals = new Set([...before.hotCues, ...before.memoryCues].map((c) => JSON.stringify(c)))
  const generated = new Set([...merged.hotCues, ...merged.memoryCues].map((c) => JSON.stringify(c)))
  preview.added = [...generated].filter((c) => !originals.has(c)).length
  preview.removed = [...originals].filter((c) => !generated.has(c)).length
  preview.status = preview.reasons.length ? 'partial' : 'ready'
  preview.signature = createHash('sha256')
    .update(JSON.stringify([identity, song.filePath, song.setItemId, before, merged]))
    .digest('hex')
  return { preview, next: merged }
}
