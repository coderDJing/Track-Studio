import { describe, expect, it } from 'vitest'
import {
  buildBatchTransitionClashResolutionChanges,
  buildTransitionBassSwapChanges,
  buildTransitionClashResolutionChanges,
  detectTransitionBassClash,
  detectTransitionClash
} from './studioTransitionClash'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeGainPoint, MixtapeTrack } from './types'

function makeTrack(
  id: string,
  sections: Array<{
    startSec: number
    endSec: number
    kind: 'intro' | 'drop' | 'groove' | 'outro'
  }>,
  withStems = false
): MixtapeTrack {
  return {
    id,
    mixOrder: 1,
    filePath: `/music/${id}.wav`,
    title: id,
    artist: 'Tester',
    bpm: 120,
    originalBpm: 120,
    duration: '01:00',
    startSec: 0,
    laneIndex: 0,
    studioPhrases: sections.map((s) => ({
      startSec: s.startSec,
      endSec: s.endSec,
      kind: s.kind
    })),
    ...(withStems
      ? {
          stemStatus: 'ready' as const,
          stemReadyAt: 1,
          stemVocalPath: `/stems/${id}_vocal.wav`,
          stemDrumsPath: `/stems/${id}_drums.wav`,
          stemBassPath: `/stems/${id}_bass.wav`,
          stemInstPath: `/stems/${id}_inst.wav`
        }
      : {})
  } as MixtapeTrack
}

function makeRow(
  outgoing: MixtapeTrack,
  outStart: number,
  incoming: MixtapeTrack,
  inStart: number,
  overlapStart: number,
  overlapEnd: number
): TransitionDirectoryRow {
  return {
    start: overlapStart,
    end: overlapEnd,
    items: [
      { track: outgoing, startSec: outStart, laneIndex: 0, startX: 0, width: 100 },
      { track: incoming, startSec: inStart, laneIndex: 1, startX: 50, width: 100 }
    ],
    bpms: [120, 120],
    keys: ['8A', '8A']
  } as unknown as TransitionDirectoryRow
}

describe('studioTransitionClash', () => {
  it('returns null when outro overlaps intro without active phrase clash', () => {
    const outTrack = makeTrack('a', [
      { startSec: 0, endSec: 40, kind: 'drop' },
      { startSec: 40, endSec: 60, kind: 'outro' }
    ])
    const inTrack = makeTrack('b', [
      { startSec: 0, endSec: 20, kind: 'intro' },
      { startSec: 20, endSec: 60, kind: 'drop' }
    ])
    const row = makeRow(outTrack, 0, inTrack, 40, 40, 60)
    expect(
      detectTransitionClash(
        row,
        () => 60,
        () => 60
      )
    ).toBeNull()
  })

  it('detects active phrase clash and resolves via midCarve when stems are unavailable', () => {
    const outTrack = makeTrack('a', [{ startSec: 0, endSec: 60, kind: 'drop' }])
    const inTrack = makeTrack('b', [{ startSec: 0, endSec: 60, kind: 'groove' }])
    const row = makeRow(outTrack, 0, inTrack, 44, 44, 60)

    const clash = detectTransitionClash(
      row,
      () => 60,
      () => 60
    )
    expect(clash).not.toBeNull()
    expect(clash?.totalSec).toBeCloseTo(16, 1)
    expect(clash?.hasStems).toBe(false)
    expect(clash?.resolved).toBe(false)

    const changes = buildTransitionClashResolutionChanges({
      row,
      clash: clash!,
      mode: 'midCarve',
      side: 'outgoing',
      durationOf: () => 60
    })
    expect(changes).toHaveLength(1)
    expect(changes[0].field).toBe('midEnvelope')

    outTrack.midEnvelope = changes[0].after as MixtapeGainPoint[]
    const after = detectTransitionClash(
      row,
      () => 60,
      () => 60
    )
    expect(after?.resolved).toBe(true)
    expect(after?.resolvedBy).toBe('eq')
  })

  it('detects clash and resolves via vocalStem when both tracks have stems', () => {
    const outTrack = makeTrack('a', [{ startSec: 0, endSec: 60, kind: 'drop' }], true)
    const inTrack = makeTrack('b', [{ startSec: 0, endSec: 60, kind: 'drop' }], true)
    const row = makeRow(outTrack, 0, inTrack, 48, 48, 60)

    const clash = detectTransitionClash(
      row,
      () => 60,
      () => 60
    )
    expect(clash?.hasStems).toBe(true)
    expect(clash?.resolved).toBe(false)

    const changes = buildTransitionClashResolutionChanges({
      row,
      clash: clash!,
      mode: 'vocalStem',
      side: 'outgoing',
      durationOf: () => 60
    })
    expect(changes).toHaveLength(1)
    expect(changes[0].field).toBe('vocalEnvelope')

    outTrack.vocalEnvelope = changes[0].after as MixtapeGainPoint[]
    const after = detectTransitionClash(
      row,
      () => 60,
      () => 60
    )
    expect(after?.resolved).toBe(true)
    expect(after?.resolvedBy).toBe('stem')
  })

  it('batches vocal and bass clash resolution across multiple unresolved transitions without clobbering shared tracks', () => {
    const t1 = makeTrack('t1', [{ startSec: 0, endSec: 60, kind: 'drop' }], false)
    const t2 = makeTrack('t2', [{ startSec: 0, endSec: 60, kind: 'groove' }], false)
    const t3 = makeTrack('t3', [{ startSec: 0, endSec: 60, kind: 'drop' }], false)
    const r1 = makeRow(t1, 0, t2, 48, 48, 60)
    const r2 = makeRow(t2, 48, t3, 96, 96, 108)

    const batch = buildBatchTransitionClashResolutionChanges({
      rows: [r1, r2],
      sourceDurationOf: () => 60,
      durationOf: () => 60
    })
    const keys = batch.map((c) => `${c.id}:${c.field}`)
    expect(keys).toContain('t1:midEnvelope')
    expect(keys).toContain('t2:midEnvelope')
    expect(keys).toContain('t1:lowEnvelope')
    expect(keys).toContain('t2:lowEnvelope')
    expect(keys).toContain('t3:lowEnvelope')
    expect(new Set(keys).size).toBe(keys.length)

    const tracks = new Map([
      ['t1', t1],
      ['t2', t2],
      ['t3', t3]
    ])
    for (const change of batch) {
      const target = tracks.get(change.id)!
      ;(target as Record<string, unknown>)[change.field] = change.after
    }
    expect(
      detectTransitionClash(
        r1,
        () => 60,
        () => 60
      )?.resolved
    ).toBe(true)
    expect(
      detectTransitionClash(
        r2,
        () => 60,
        () => 60
      )?.resolved
    ).toBe(true)
    expect(detectTransitionBassClash(r1, () => 60)?.resolved).toBe(true)
    expect(detectTransitionBassClash(r2, () => 60)?.resolved).toBe(true)
  })

  it('detects double bass clash and resolves via midpoint low EQ swap', () => {
    const outTrack = makeTrack('a', [], false)
    const inTrack = makeTrack('b', [], false)
    const row = makeRow(outTrack, 0, inTrack, 48, 48, 60)

    const before = detectTransitionBassClash(row, () => 60)
    expect(before?.resolved).toBe(false)
    expect(before?.hasStems).toBe(false)

    const changes = buildTransitionBassSwapChanges({ row, durationOf: () => 60 })
    expect(changes).toHaveLength(2)
    expect(changes.map((c) => c.field)).toEqual(['lowEnvelope', 'lowEnvelope'])

    outTrack.lowEnvelope = changes[0].after as MixtapeGainPoint[]
    inTrack.lowEnvelope = changes[1].after as MixtapeGainPoint[]
    const after = detectTransitionBassClash(row, () => 60)
    expect(after?.resolved).toBe(true)
    expect(after?.resolvedBy).toBe('eq')
  })

  it('resolves double bass clash via bass stem envelope when both tracks have stems', () => {
    const outTrack = makeTrack('a', [], true)
    const inTrack = makeTrack('b', [], true)
    const row = makeRow(outTrack, 0, inTrack, 48, 48, 60)

    const changes = buildTransitionBassSwapChanges({ row, durationOf: () => 60 })
    expect(changes).toHaveLength(2)
    expect(changes.map((c) => c.field)).toEqual(['bassEnvelope', 'bassEnvelope'])

    outTrack.bassEnvelope = changes[0].after as MixtapeGainPoint[]
    inTrack.bassEnvelope = changes[1].after as MixtapeGainPoint[]
    const after = detectTransitionBassClash(row, () => 60)
    expect(after?.resolved).toBe(true)
    expect(after?.resolvedBy).toBe('stem')
  })
})
