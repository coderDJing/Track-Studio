// Run: pnpm exec vitest run src/shared/setTransitions.spec.ts
import { describe, expect, it } from 'vitest'
import { diagnoseSetTransitions } from './setTransitions'
import type { SetAutoOrderSong } from './setAutoOrder'

const song = (setItemId: string, extra: Partial<SetAutoOrderSong> = {}): SetAutoOrderSong => ({
  setItemId,
  artist: undefined,
  title: setItemId,
  genre: undefined,
  key: 'Am',
  bpm: 128,
  energyScore: 60,
  energyAlgorithmVersion: 16,
  ...extra
})

describe('SET transitions', () => {
  it('checks every adjacent pair in draft order without truncating to the largest gaps', () => {
    const a = song('a')
    const b = song('b', { key: '2B', bpm: 146, energyScore: 80 })
    const result = diagnoseSetTransitions([a, b, a, b, a])
    expect(result[0]).toBeNull()
    for (const pair of result.slice(1)) expect(pair?.risks).toEqual(['tempo', 'key', 'energy'])
    expect(result[1]).toMatchObject({ from: a, to: b, energy: 'up', delta: 20 })
    expect(result[4]).toMatchObject({ from: b, to: a, energy: 'down', delta: -20 })
    expect(
      diagnoseSetTransitions([a, song('c', { key: 'Em', energyScore: 79 })])[1]?.risks
    ).toEqual([])
  })
  it('recognizes half and double time without warning on variable grids', () => {
    const pairs = diagnoseSetTransitions([
      song('a'),
      song('b', { bpm: 65 }),
      song('c', { bpm: 132 }),
      song('d', { dynamicBpms: [100, 170] })
    ])
    expect(pairs.map((p) => p?.tempo)).toEqual([undefined, 'half', 'double', 'variable'])
    expect(pairs.flatMap((p) => p?.risks ?? [])).toEqual([])
  })
  it('leaves unmeasured, unavailable or stale tracks unclassified', () => {
    const a = song('a')
    for (const fields of [
      { fileMissing: true },
      { neteasePendingDownload: true },
      { key: '', bpm: undefined, energyScore: undefined }
    ]) {
      expect(diagnoseSetTransitions([a, song('b', fields)])[1]).toMatchObject({
        tempo: 'unknown',
        key: 'unknown',
        energy: 'unknown',
        risks: []
      })
    }
    expect(
      diagnoseSetTransitions([a, song('b', { energyAlgorithmVersion: 11, energyScore: 0 })])[1]
    ).toMatchObject({ energy: 'mixed', risks: [] })
    expect(
      diagnoseSetTransitions([
        a,
        song('b', { energySourceGridSignature: 'old', beatGridMap: { signature: 'new' } })
      ])[1]?.energy
    ).toBe('unknown')
  })
})
