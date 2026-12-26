// Run: pnpm exec vitest run src/renderer/src/components/playlistFlow.spec.ts
import { describe, expect, it } from 'vitest'
import { createSongBeatGridMapV2FromClips } from '@shared/songBeatGridMapV2'
import { toSetAutoOrderSong, type SetAutoOrderSong } from '@shared/setAutoOrder'
import type { ISongInfo } from 'src/types/globals'
import { flowBlocks, flowGeometry, flowIndex, readFlow } from './playlistFlow'

function song(setItemId: string, extra: Partial<SetAutoOrderSong> = {}): SetAutoOrderSong {
  return {
    setItemId,
    title: setItemId,
    artist: undefined,
    genre: undefined,
    key: 'Am',
    bpm: 128,
    energyScore: 50,
    energyAlgorithmVersion: 16,
    ...extra
  }
}

describe('PlaylistFlow', () => {
  it('aligns equivalent tempos across adjacent tracks without modifying the originals', () => {
    const songs = [128, 65, 65, 130, undefined, 87, 174, 140].map((bpm, i) =>
      song(String(i), { bpm })
    )
    const folded = readFlow(songs, 'energy', true, 'Camelot')
    expect(folded.map((p) => p.tempo?.low)).toEqual([128, 130, 130, 130, undefined, 87, 87, 140])
    expect(folded[1].tempo).toMatchObject({ mark: '×2', detail: '65 ×2 → 130' })
    expect(folded[6].tempo?.mark).toBe('÷2')
    expect(readFlow(songs, 'energy', false, 'Camelot').map((p) => p.tempo?.low)).toEqual([
      128,
      65,
      65,
      130,
      undefined,
      87,
      174,
      140
    ])
  })

  it('uses the same beat grid for the playlist and preview, and breaks the tempo line at variable BPM', () => {
    const grid = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, downbeatBeatOffset: 0, bpm: 62 },
        { startSec: 96, anchorSec: 96, downbeatBeatOffset: 0, bpm: 66 }
      ],
      'manual'
    )!
    const local = {
      ...song('b'),
      filePath: 'b.wav',
      beatGridMap: grid,
      energySourceGridSignature: grid.signature
    } as ISongInfo
    const points = readFlow([song('a'), local, song('c', { bpm: 64 })], 'energy', true, 'Classic')
    expect(points[1]).toEqual(
      readFlow([song('a'), toSetAutoOrderSong(local, 'b')], 'energy', true, 'Classic')[1]
    )
    expect(points[1].tempo).toMatchObject({ dynamic: true, low: 62, high: 66, mark: '' })
    expect(points[2].tempo?.low).toBe(64)
    const { current } = flowGeometry(points, [], 300)
    expect(current.range).toContain('M100')
    expect(current.tempo.match(/M/g)).toHaveLength(2)
  })

  it('does not compare stale, unavailable or cross-version energy', () => {
    const songs = [
      song('a', { energyScore: 0 }),
      song('b', { energyAlgorithmVersion: 15 }),
      song('c', { energySourceGridSignature: 'old', beatGridMap: { signature: 'new' } }),
      song('d', { fileMissing: true }),
      song('e', { neteasePendingDownload: true }),
      song('f', { dynamicBpms: [120, 130] }),
      song('g'),
      song('h')
    ]
    const points = readFlow(songs, 'energy', false, 'Camelot')
    expect(points.map((p) => p.score)).toEqual([
      0,
      50,
      undefined,
      undefined,
      undefined,
      undefined,
      50,
      50
    ])
    expect(points[3]).toMatchObject({ tempo: undefined, key: '' })
    const { current } = flowGeometry(points, [], 800)
    expect(current.energy.match(/M/g)).toHaveLength(3)
    expect(current.energy.match(/V/g)).toHaveLength(1)
  })

  it('only shows valid auxiliary scores and uses harmonic neighbors in chart order', () => {
    const energyAnalysis = { drivingScore: 40, highEnergyCoverageScore: 26 }
    const songs = [
      song('a', { energyAnalysis }),
      song('b', { key: 'Em' }),
      song('c', { key: '2B', energyScore: undefined, energyAnalysis }),
      song('d', { key: '' })
    ]
    const drive = readFlow(songs, 'drivingScore', false, 'Camelot')
    expect(drive.map((p) => p.score)).toEqual([40, undefined, undefined, undefined])
    expect(drive.map((p) => p.harmonic)).toEqual([undefined, true, false, undefined])
    expect(drive[0].key).toBe('8A')
    expect(readFlow(songs, 'highEnergyCoverageScore', false, 'Classic')[0]).toMatchObject({
      key: 'Am',
      score: 26
    })
  })

  it('keeps original and preview on the same axes and avoids per-song labels in dense sets', () => {
    const points = readFlow(
      [song('a'), song('b', { bpm: 140 }), song('c', { bpm: 132 })],
      'energy',
      false,
      'Classic'
    )
    const chart = flowGeometry(points, points.slice().reverse(), 60)
    expect(chart.labels).toHaveLength(0)
    expect(chart.current.tempo).not.toBe(chart.original.tempo)
    expect(chart.current.energy).toBe(chart.original.energy)
    expect(flowGeometry([], [], 0).current.tempo).toBe('')
  })

  it('uses visible positions for lock ranges and hit testing, even for repeated paths', () => {
    const rows = ['a', 'b', 'c', 'd'].map(
      (setItemId, i) =>
        ({ filePath: 'same.wav', setItemId, orderBlockId: i < 2 ? 'locked' : '' }) as ISongInfo
    )
    expect(flowBlocks(rows)).toEqual([{ id: 'locked', start: 0, end: 2 }])
    expect(
      flowBlocks(
        rows,
        new Map([
          ['c', 'new'],
          ['d', 'new']
        ])
      )
    ).toEqual([{ id: 'new', start: 2, end: 4 }])
    expect([-1, 0, 24, 25, 99, 100].map((x) => flowIndex(x, 100, 4))).toEqual([0, 0, 0, 1, 3, 3])
    expect(flowIndex(2, 0, 0)).toBe(-1)
  })
})
