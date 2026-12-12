import { effectScope } from 'vue'
import { bindFreeTempoTracks } from './studioFreeTempo'
import { createTrackTimeMapFromSnapshotPayload } from './trackTimeMapFactory'
import { serializeTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { studioHandoffStyle } from './studioHandoffStyle'
import { retimeHandoffPreset } from './retimeHandoffPreset'
import { expect, it } from 'vitest'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { listTransitionRanges } from './transitionDirectory'
import { handoffTempo } from './studioHandoffTempo'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import type { MixtapeProjectBpmEnvelopeSnapshot } from './types'

const before: MixtapeProjectBpmEnvelopeSnapshot = {
  bpmEnvelope: [0, 80, 192, 270].map((sec) => ({ sec, bpm: 120, source: 'manual' })),
  bpmEnvelopeDurationSec: 270,
  gridPhaseOffsetSec: 0.15
}
const items = [0, 96, 192].map((startSec, i) => ({
  startSec,
  laneIndex: i % 2,
  startX: 0,
  width: 1,
  track: parseSnapshot(
    {
      id: String(i),
      filePath: i + '.wav',
      infoJson: JSON.stringify({
        startSec,
        durationSec: 120,
        bpm: 120,
        originalBpm: i === 1 ? 132 : 120,
        gridBaseBpm: i === 1 ? 132 : 120
      })
    },
    i,
    ''
  )
}))
it('keeps independent heads and tails on the actual overlap without changing the master lane', () => {
  const scope = effectScope()
  const tracks = { value: items.map((i) => ({ ...i.track })) }
  const freeTempoPairs = [{ outgoing: '0', incoming: '1' }]
  const ramp = handoff(before).model.plan('full')!
  const original = JSON.stringify(ramp)
  const read = (index: number, pairs = freeTempoPairs) => {
    const rt = buildTrackRuntimeTempoSnapshot({
      track: tracks.value[index],
      sourceDurationSec: 120,
      previewClock: { ...ramp, freeTempoPairs: pairs }
    })
    const payload = serializeTrackRuntimeTempoSnapshot(rt)
    return { map: createTrackTimeMapFromSnapshotPayload(payload), ranges: payload.freeTempoRanges }
  }
  scope.run(() =>
    bindFreeTempoTracks(
      tracks,
      (track, points) =>
        buildTrackRuntimeTempoSnapshot({
          track,
          sourceDurationSec: 120,
          previewClock: { bpmEnvelope: points, freeTempoPairs: [] }
        }).durationSec
    )
  )
  try {
    expect(read(0).ranges).toEqual([{ start: 96, end: 120 }])
    expect(read(1).ranges).toEqual(read(0).ranges)
    expect(read(0).map.sampleBpmAtLocal(108)).toBe(120)
    expect(read(1).map.sampleBpmAtLocal(12)).toBe(132)
    expect(read(1).map.mapLocalToSource(12)).toBeCloseTo(12, 4)
    expect(read(2).ranges).toBeUndefined()
    expect(read(1).map.sampleBpmAtLocal(55)).toBeCloseTo(read(1, []).map.sampleBpmAtLocal(55))
    expect(read(0, []).map.sampleBpmAtLocal(108)).toBeCloseTo(read(1, []).map.sampleBpmAtLocal(12))
    expect(JSON.stringify(ramp)).toBe(original)
    const both = [...freeTempoPairs, { outgoing: '1', incoming: '2' }]
    expect(read(1, both).ranges).toHaveLength(2)
    tracks.value[0].mixOutSec = 117
    tracks.value[1].startSec = 100
    expect(read(1).ranges).toEqual([{ start: 100, end: 117 }])
    tracks.value[1].startSec = 140
    expect(read(1).ranges).toBeUndefined()
  } finally {
    scope.stop()
  }
})

function handoff(snapshot: MixtapeProjectBpmEnvelopeSnapshot) {
  const rows = listTransitionRanges(
    items,
    (track) =>
      buildTrackRuntimeTempoSnapshot({
        track,
        sourceDurationSec: 120,
        previewClock: snapshot
      }).durationSec
  )
  return { row: rows[0], model: handoffTempo(rows[0], snapshot, 192, () => 120)! }
}
it.each([0.12, 0.33, 0.8])(
  'holds the outgoing tempo until the selected fraction %s of the audible overlap',
  (fraction) => {
    const first = handoff(before)
    const after = first.model.plan('custom', fraction)!
    const next = handoff(after)
    expect(next.model.mode).toBe('custom')
    const at = next.model.pivot!
    expect((at - next.row.start) / (next.row.end - next.row.start)).toBeCloseTo(fraction, 4)
    const grid = createMixtapeMasterGrid({ points: after.bpmEnvelope, fallbackBpm: 120 })
    expect(grid.sampleBpmAtSec(at - 0.05)).toBeCloseTo(120)
    expect(grid.sampleBpmAtSec((at + next.row.end) / 2)).toBeCloseTo(126)
    expect(grid.sampleBpmAtSec(192)).toBeCloseTo(120)
    expect(handoff(next.model.plan('half')!).model.mode).toBe('half')
  }
)
it.each(['full', 'half'] as const)(
  'retains the %s ramp on the actual resized audible overlap',
  (mode) => {
    const first = handoff(before)
    expect(first.model.mode).toBeUndefined()
    const after = first.model.plan(mode)!
    expect(after.bpmEnvelope.filter((p) => p.sec < 96 || p.sec >= 192)).toEqual(before.bpmEnvelope)
    const next = handoff(after)
    expect(next.model.mode).toBe(mode)
    expect(next.row.end).toBeLessThan(first.row.end)
    const clock = createMixtapeMasterGrid({ points: after.bpmEnvelope, fallbackBpm: 120 })
    expect(clock.sampleBpmAtSec(next.row.end)).toBeCloseTo(132, 2)
    expect(clock.sampleBpmAtSec(192)).toBe(120)
    if (mode === 'half') {
      const plateau = after.bpmEnvelope.find((p) => p.sec > 96 && p.sec < next.row.end - 1)!
      expect(plateau.bpm).toBe(120)
      expect((plateau.sec - 96) * 120).toBeCloseTo((next.row.end - plateau.sec) * 126, 0)
    }
    expect(handoff(next.model.plan(mode === 'half' ? 'full' : 'half')!).model.mode).toBe(
      mode === 'half' ? 'full' : 'half'
    )
  }
)

it('preserves a manual tempo point immediately beyond the original exit when slowing down', () => {
  const row = handoff(before).row
  const slow = {
    ...row,
    items: row.items.map((it, i) =>
      i === 0 ? it : { ...it, track: { ...it.track, gridBaseBpm: 90, originalBpm: 90 } }
    )
  }
  const points = [
    ...before.bpmEnvelope,
    { sec: row.end + 0.1, bpm: 120, source: 'manual' as const }
  ].sort((a, b) => a.sec - b.sec)
  const protectedClock = { ...before, bpmEnvelope: points }
  expect(handoffTempo(slow, protectedClock, 192, () => 120)!.plan('full')).toBeUndefined()
  expect(
    handoffTempo(slow, before, 192, () => 120)!
      .plan('full')
      ?.bpmEnvelope.some((p) => p.bpm === 90)
  ).toBe(true)
})

it('keeps a four-beat bass gap and a manually positioned pivot when the tempo changes afterwards', () => {
  const original = handoff(before).row
  const row = { ...original, items: original.items.map((i) => ({ ...i, track: { ...i.track } })) }
  const style = studioHandoffStyle(row, () => 120, before)!
  const selected = { beat: 18, gap: 4 as const }
  for (const c of style.plan('bassSwap', 75, selected)!)
    Object.assign(row.items.find((i) => i.track.id === c.id)!.track, { [c.field]: c.after })
  const next = handoffTempo(row, before, 192, () => 120)!.plan('half')!
  const edits = retimeHandoffPreset(row, before, next, 192, () => 120)!
  for (const c of edits)
    Object.assign(row.items.find((i) => i.track.id === c.id)!.track, { [c.field]: c.after })
  const restored = studioHandoffStyle({ ...row, end: handoff(next).row.end }, () => 120, next)!
  expect(restored.identify()).toEqual({ style: 'bassSwap', strength: 75 })
  expect(restored.timing).toEqual(selected)
})

it('retimes independent swaps and leaves a hand-edited band in place', () => {
  const original = handoff(before).row
  const row = { ...original, items: original.items.map((i) => ({ ...i, track: { ...i.track } })) }
  const model = studioHandoffStyle(row, () => 120, before)!
  const apply = (edits: NonNullable<ReturnType<typeof model.planSwap>>) => {
    for (const c of edits)
      Object.assign(row.items.find((i) => i.track.id === c.id)!.track, { [c.field]: c.after })
  }
  apply(model.planSwap('volume', { beat: 22, gap: 2 })!)
  apply(model.planSwap('high', { beat: 35, gap: 1 })!)
  apply(model.planBand('mid', 'fadeIn')!)
  const next = handoffTempo(row, before, 192, () => 120)!.plan('full')!
  const edits = retimeHandoffPreset(row, before, next, 192, () => 120)!
  expect(new Set(edits.map((e) => e.field))).toEqual(new Set(['volumeEnvelope', 'highEnvelope']))
  apply(edits)
  const restored = studioHandoffStyle({ ...row, end: handoff(next).row.end }, () => 120, next)!
  expect(restored.swaps.map((s) => s.timing)).toEqual([
    { beat: 22, gap: 2 },
    { beat: 35, gap: 1 }
  ])
})
