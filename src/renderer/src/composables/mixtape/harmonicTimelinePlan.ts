import { studioOrderVariations } from './studioOrderVariations'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import { lockedMixSpans } from '@shared/mixtapePositionLocks'
import {
  defaultMixtapeOrderOptions,
  groupMixtapeSongs,
  orderMixtapeGroups,
  resolveManualGroupOrder
} from '@shared/mixtapeHarmonicOrder'
import { getSetAutoOrderEnergy, type SetAutoOrderMode } from '@shared/setAutoOrder'
import { getTransposedKey, normalizeCamelotKey } from '@shared/keyDisplay'
import { keyRelation } from '@shared/mixtapeHarmony'
import { roundSampleSec, type ArrangementChanges } from '@shared/mixtapeSampleClips'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import type { MixtapeTrack, TimelineTrackLayout } from './types'

export function harmonicTimelinePlan(
  layout: TimelineTrackLayout[],
  laneCount: number,
  mode: SetAutoOrderMode | 'manual',
  grid: ReturnType<typeof createMixtapeMasterGrid>,
  durationAt: (track: MixtapeTrack, start: number) => number,
  manualIds: readonly string[] | null = null,
  options = defaultMixtapeOrderOptions,
  offerVariations = false
) {
  const targetBpm = grid.points[0]?.bpm
  const fixedBpm =
    grid.points.length >= 2 && grid.points.every((p) => p.bpm === targetBpm) ? targetBpm : undefined
  const songs = layout
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    .map((item, index) => {
      const clips = item.track.beatGridMap?.clips
      const sourceBpm =
        clips?.[0]?.bpm || item.track.gridBaseBpm || item.track.originalBpm || item.track.bpm
      const speedPercent =
        fixedBpm &&
        sourceBpm &&
        sourceBpm > 0 &&
        (!clips || clips.every((clip) => clip.bpm === sourceBpm))
          ? ((fixedBpm - sourceBpm) / sourceBpm) * 100
          : undefined
      return {
        id: item.track.id,
        title: item.track.title,
        artist: item.track.artist,
        positionLockIds: item.track.positionLockIds,
        laneIndex: item.track.laneIndex,
        mixOrder: item.track.mixOrder,
        from: index + 1,
        energyScore: item.track.energyScore,
        energyAlgorithmVersion: item.track.energyAlgorithmVersion,
        end: item.startSec + durationAt(item.track, item.startSec),
        genre: item.track.genre,
        track: item.track,
        setItemId: item.track.id,
        start: item.startSec,
        lane: item.laneIndex,
        key: arrangementKey(item.track),
        pitchSemitones: item.track.pitchSemitones ?? 0,
        masterTempo: item.track.masterTempo,
        bpm: item.track.originalBpm || item.track.gridBaseBpm || item.track.bpm,
        sourceBpm,
        speedPercent:
          speedPercent !== undefined && Math.abs(speedPercent) >= 0.5 ? speedPercent : undefined
      }
    })
  const protectedSpans = lockedMixSpans(songs)
  const groups = groupMixtapeSongs(songs, protectedSpans)
  const orderSlots = songs.map((s) => s.mixOrder).sort((a, b) => a - b)
  const originalEnd = groups.map((group) => Math.max(...group.map((s) => s.end)))
  const locked = new Set(groups.flatMap((g) => (g.length > 1 ? g.map((s) => s.id) : [])))
  const protections = groups.map((g) => {
    const joins = protectedSpans.filter(
      (p) => p.first >= g[0].from - 1 && p.last <= g[g.length - 1].from - 1 && p.end > p.start
    )
    if (!joins.length) return null
    return {
      start: Math.min(...joins.map((j) => j.start)) - g[0].start,
      end: Math.max(...joins.map((j) => j.end)) - g[0].start
    }
  })
  function place(sequence: number[], deltas = new Map<number, number>()) {
    const lastChanged = sequence.reduce((last, group, slot) => (group === slot ? last : slot), -1)
    const changed = lastChanged >= 0
    const rows: {
      id: string
      title: string
      artist: string
      genre?: string
      sourceDuration: string
      key?: string
      priorKey?: string
      pitchDelta: number
      relation: 'same' | 'compatible' | 'distant' | null
      energy?: number
      energyVersion?: number
      bpm?: number
      speedPercent?: number
      from: number
      at: number
      group: string
      locked: boolean
    }[] = []
    const change: ArrangementChanges = {
      positions: [],
      samples: [],
      order: [],
      transition: {
        layout: songs.map((s) => ({
          id: s.id,
          startSec: s.start,
          locks: s.positionLockIds ?? [],
          ...(s.track.startSec === undefined ? { implicitStart: true as const } : {})
        })),
        automation: []
      }
    }
    const laneEnds = Array<number>(laneCount).fill(-Infinity)
    let end = 0,
      lastStart = 0,
      unsafeTempo = false,
      protectedUntil = 0
    let samePrefix = true
    for (const [slot, index] of sequence.entries()) {
      const group = groups[index],
        first = group[0],
        old = first.start
      samePrefix &&= slot === index
      const gap = slot
        ? grid.mapSecToBeats(groups[slot][0].start) - grid.mapSecToBeats(originalEnd[slot - 1])
        : 0
      const target = slot ? grid.mapBeatsToSec(grid.mapSecToBeats(end) + gap) : old
      let start = slot === 0 && changed ? songs[0].start : old,
        rotation = 0
      if (changed && slot && !samePrefix) {
        let best = Infinity
        for (let r = 0; r < laneCount; r++) {
          let minStart = Math.max(lastStart + 0.0002, protectedUntil)
          const protectedPart = protections[index]
          if (protectedPart)
            minStart = Math.max(minStart, Math.max(...laneEnds) - protectedPart.start)
          for (const s of group)
            minStart = Math.max(minStart, laneEnds[(s.lane + r) % laneCount] - (s.start - old))
          if (mode === 'manual' && slot > lastChanged && r === 0 && old >= minStart) {
            start = old
            break
          }
          const phase = grid.mapSecToBeats(old)
          const bars = Math.max(
            Math.ceil((grid.mapSecToBeats(minStart) - phase - 0.000001) / 4),
            Math.round((grid.mapSecToBeats(target) - phase) / 4)
          )
          const candidate = roundSampleSec(Math.max(minStart, grid.mapBeatsToSec(phase + 4 * bars)))
          const error = Math.abs(candidate - target)
          if (error < best - 0.0001) {
            best = error
            start = candidate
            rotation = r
          }
        }
      }
      // Each protected join keeps its exact local clock as well as its time offset.
      // A linear master tempo curve is identical on two spans iff it agrees at their
      // endpoints and every breakpoint of either translated curve.
      if (group.length > 1 && Math.abs(start - old) > 0.0001) {
        const span = protections[index]?.end ?? originalEnd[index] - old
        const boundaries = [
          0,
          span,
          ...grid.points
            .flatMap((p) => [p.sec - old, p.sec - start])
            .filter((t) => t > 0 && t < span)
        ]
        unsafeTempo ||= boundaries.some(
          (t) => Math.abs(grid.sampleBpmAtSec(old + t) - grid.sampleBpmAtSec(start + t)) > 0.0001
        )
      }
      if (protections[index])
        protectedUntil = Math.max(protectedUntil, start + protections[index]!.end)
      end = 0
      for (const s of group) {
        const at = roundSampleSec(start + s.start - old),
          lane = (s.lane + rotation) % laneCount
        const right = at + durationAt(s.track, at)
        end = Math.max(end, right)
        lastStart = Math.max(lastStart, at)
        laneEnds[lane] = Math.max(laneEnds[lane], right)
        const from = s.from
        const orderSlot = orderSlots[rows.length]
        // Persist the previously implicit lane when the new list index would change it.
        const prior = s.laneIndex ?? null
        const next = rotation
          ? lane
          : prior !== null
            ? prior
            : rows.length % 2 === lane
              ? null
              : lane
        const pitchDelta = deltas.get(index) ?? 0
        const planPitch = options.allowPitch && mode !== 'manual'
        const key = pitchDelta ? getTransposedKey(s.key, pitchDelta, 'Camelot') : s.key
        change.order!.push({
          id: s.id,
          before: { order: s.mixOrder, lane: prior, ...(planPitch && { pitch: s.pitchSemitones }) },
          after: {
            order: changed ? orderSlot : s.mixOrder,
            lane: changed ? next : prior,
            ...(planPitch && { pitch: s.pitchSemitones + pitchDelta })
          }
        })
        const previous = normalizeCamelotKey(rows.at(-1)?.key || '')
        const current = normalizeCamelotKey(key || '')
        rows.push({
          id: s.id,
          title: s.title,
          artist: s.artist,
          genre: s.genre,
          sourceDuration: s.track.duration,
          key,
          pitchDelta,
          priorKey: pitchDelta ? s.key : undefined,
          relation: keyRelation(previous, current, options.harmony) ?? null,
          energy: getSetAutoOrderEnergy(s),
          energyVersion: s.energyAlgorithmVersion,
          bpm: s.sourceBpm,
          speedPercent: s.speedPercent,
          from,
          at,
          group: first.id,
          locked: locked.has(s.id)
        })
        const beforeImplicit = s.track.startSec === undefined
        if (Math.abs(s.start - at) > 0.00005 || (changed && beforeImplicit))
          change.positions.push({
            id: s.id,
            before: s.start,
            after: at,
            ...(beforeImplicit && { beforeImplicit: true })
          })
      }
    }
    return {
      rows,
      orderChanged: changed,
      pitchCount: deltas.size,
      changed: changed || deltas.size > 0,
      unsafeTempo,
      change,
      staleOrder: false
    }
  }
  const alternatives: ReturnType<typeof place>[] = []
  if (mode === 'manual') {
    const original = groups.map((_, i) => i)
    const sequence = manualIds ? resolveManualGroupOrder(groups, manualIds) : original
    return { ...place(sequence ?? original), staleOrder: sequence === null, alternatives }
  }
  const { order, original, cost, pitches } = orderMixtapeGroups(groups, mode, options)
  const best = place(order, pitches(order).deltas)
  function propose(chosen: number[], primary: ReturnType<typeof place>) {
    if (offerVariations && !primary.unsafeTempo) {
      for (const seq of studioOrderVariations(chosen, options, cost)) {
        const next = place(seq, pitches(seq).deltas)
        if (!next.unsafeTempo) alternatives.push(next)
        if (alternatives.length === 5) break
      }
    }
    return { ...primary, alternatives }
  }
  if (!best.unsafeTempo) return propose(order, best)
  // A tempo ramp can pin a hand-tuned transition to its current musical clock.
  // Evaluate other improving orders, including ordering the free blocks around that pin.
  const rank = new Map(order.map((v, i) => [v, i]))
  const anchored = [...original]
  const begin = Number(options.keepFirst)
  const limit = groups.length - Number(options.keepLast)
  for (let start = begin; start < limit;) {
    if (groups[start].length > 1) {
      start++
      continue
    }
    let end = start + 1
    while (end < limit && groups[end].length === 1) end++
    anchored.splice(
      start,
      end - start,
      ...original.slice(start, end).sort((a, b) => rank.get(a)! - rank.get(b)!)
    )
    start = end
  }
  const candidates = [anchored]
  if (groups.length <= 24)
    for (let i = begin; i < limit; i++)
      for (let j = begin; j < limit; j++) {
        if (i === j) continue
        const variant = [...original]
        variant.splice(j, 0, ...variant.splice(i, 1))
        candidates.push(variant)
      }
  const initial = cost(original),
    seen = new Set([order.join(',')])
  for (const { seq } of candidates
    .map((seq) => ({ seq, score: cost(seq) }))
    .filter((c) => c.score < initial)
    .sort((a, b) => a.score - b.score)) {
    const signature = seq.join(',')
    if (seen.has(signature)) continue
    seen.add(signature)
    const candidate = place(seq, pitches(seq).deltas)
    if (!candidate.unsafeTempo) return propose(seq, candidate)
  }
  return propose(order, best)
}
