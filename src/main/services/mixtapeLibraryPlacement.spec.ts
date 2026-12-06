import { expect, it, vi } from 'vitest'
import { findLibraryBackings } from './mixtapeLibraryMatch'
import { nearbyPhraseRoles, type PhraseRoles } from '../../shared/mixtapePhraseRoles'
vi.mock('../libraryDb', () => ({ getLibraryDb: () => ({}) }))
vi.mock('./cacheMaintenance', () => ({ findSongListRoot: async () => '' }))
vi.mock('../libraryCacheDb', () => ({
  loadExternalAnalysisCacheEntryByFilePath: async () => undefined
}))

const target = {
  filePath: '/music/target.wav',
  info: {
    key: '7B',
    bpm: 120,
    durationSec: 100,
    hotCues: ['Breakdown / Bridge', 'Groove / Verse', 'Drop / Chorus'].map((comment, i) => ({
      slot: i,
      label: 'ABC'[i],
      sec: 8 + 16 * i,
      comment
    }))
  }
}
async function choices(role: 'vocal' | 'instrumental', roles: PhraseRoles, repeatedVocal = false) {
  const result = await findLibraryBackings({
    key: '7B',
    filePath: '/music/source.wav',
    bpm: 120,
    duration: 16,
    target,
    role,
    sourcePosition: { filePath: '/music/source.wav', sec: 10, radius: 4, roles, repeatedVocal }
  })
  return result?.[0]?.placements?.map((p) => p.label)
}
it('offers different cue points on the same track for a marked chorus, verse and bridge, preserving unmarked cue order', async () => {
  expect(await choices('instrumental', { vocal: 'chorus' })).toEqual([
    'Drop / Chorus',
    'Groove / Verse',
    'Breakdown / Bridge'
  ])
  expect((await choices('instrumental', { vocal: 'bridge' }))?.[0]).toBe('Breakdown / Bridge')
  expect((await choices('instrumental', { vocal: 'verse' }))?.at(-1)).toBe('Drop / Chorus')
  expect(await choices('instrumental', {})).toEqual([
    'Breakdown / Bridge',
    'Groove / Verse',
    'Drop / Chorus'
  ])
})
it('uses recurrence to suggest a Drop while honoring an explicitly marked bridge', async () => {
  expect((await choices('instrumental', {}, true))?.[0]).toBe('Drop / Chorus')
  expect((await choices('instrumental', { vocal: 'bridge' }, true))?.[0]).toBe('Breakdown / Bridge')
  expect(await choices('vocal', {}, true)).toEqual(await choices('vocal', {}, false))
})
it('chooses the corresponding vocal entry when the roles are reversed', async () => {
  expect((await choices('vocal', { backing: 'drop' }))?.[0]).toBe('Drop / Chorus')
  expect((await choices('vocal', { backing: 'breakdown' }))?.at(-1)).toBe('Drop / Chorus')
})
it('reads explicit nearby bilingual cue labels and distinguishes a build from a chorus', () => {
  const cues = [
    { sec: 6, label: 'A', comment: 'Pre-Chorus' },
    { sec: 24, label: '副歌 / Drop' },
    { sec: 40, label: '主歌' }
  ]
  expect(nearbyPhraseRoles(cues, 8, 4)).toEqual({ backing: 'build', vocal: undefined })
  expect(nearbyPhraseRoles(cues, 22, 4)).toEqual({ vocal: 'chorus', backing: 'drop' })
  expect(nearbyPhraseRoles(cues, 40, 4).vocal).toBe('verse')
  expect(nearbyPhraseRoles(cues, 52, 4)).toEqual({})
})

const markedTarget = (starts: [number, string][], extra: Record<string, unknown> = {}) => ({
  filePath: '/music/next.wav',
  info: {
    durationSec: 96,
    bpm: 120,
    key: '7B',
    hotCues: starts.map(([sec, comment], slot) => ({
      sec,
      slot,
      label: 'ABCDEFGH'[slot],
      comment
    })),
    ...extra
  }
})
async function placements(
  target: ReturnType<typeof markedTarget>,
  role: 'instrumental' | 'vocal' = 'instrumental',
  duration = 16
) {
  return (
    (
      await findLibraryBackings({
        key: '7B',
        bpm: 120,
        filePath: '/music/source.wav',
        target,
        duration,
        role,
        limits: { pitch: 2, percent: 6 }
      })
    )?.[0]?.placements ?? []
  )
}
it('ranks both incoming roles by playable bars before the marked outro, retaining shorter choices', async () => {
  for (const role of ['instrumental', 'vocal'] as const) {
    const result = await placements(
      markedTarget([
        [64, 'Drop / Chorus'],
        [32, 'Drop / Chorus'],
        [80, 'Outro']
      ]),
      role
    )
    expect(result.map((p) => p.start)).toEqual([32, 64])
    expect(result[0].continuation).toEqual({ bars: 16, remainingSec: 48, until: 'outro' })
    expect(result[1].continuation).toEqual({ bars: 0, remainingSec: 16, until: 'outro' })
    expect(result[0].placementFit!).toBeGreaterThan(result[1].placementFit!)
  }
})
it('counts remaining musical bars at the project tempo for half-time tracks and distinguishes the file end', async () => {
  const result = await placements(
    markedTarget(
      [
        [72, 'Drop'],
        [80, 'Drop']
      ],
      { bpm: 60 }
    )
  )
  const marked = result.filter((p) => p.label === 'Drop')
  expect(marked.map((p) => p.continuation?.bars)).toEqual([4, 0])
  expect(marked[1].continuation?.until).toBe('end')
  expect(result[0].continuation!.bars).toBeGreaterThan(4)
  expect(result[0].speed).toBe(1)
})
it('finds multiple phrase lines across an unmarked track and keeps an unknown duration unknown', async () => {
  const result = await placements(markedTarget([]))
  expect(result.map((p) => p.start)).toContain(64)
  expect(result[0].start).toBe(16)
  expect((await placements(markedTarget([], { durationSec: 0 })))[0].continuation).toBeUndefined()
})
it('uses local tempo and phase after a dynamic grid edit, rejecting a phrase straddling the edit', async () => {
  const grid = {
    version: 2,
    source: 'manual',
    clips: [
      { startSec: 0, anchorSec: 0, bpm: 124, downbeatBeatOffset: 0 },
      { startSec: 24, anchorSec: 24.25, bpm: 120, downbeatBeatOffset: 0 }
    ]
  }
  const result = await placements(
    markedTarget(
      [
        [18, 'Drop'],
        [40, 'Drop']
      ],
      { beatGridMap: grid }
    )
  )
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({ start: 40.25, bpm: 120, speed: 1, bar: 22 })
})
it('tries another full phrase within a long section and counts up to an analyzed terminal outro', async () => {
  const sec = (startSec: number, endSec: number, kind: string) => ({
    startSec,
    endSec,
    startBar: startSec / 2 + 1,
    endBar: endSec / 2,
    phraseIndex: 0,
    kind,
    confidence: 1,
    energy: 0.8,
    low: 0.7,
    high: 0.5,
    novelty: 0.2
  })
  const songStructure = {
    algorithmVersion: 22,
    bpm: 120,
    barBeatOffset: 0,
    firstBeatMs: 0,
    durationSec: 96,
    sections: [sec(0, 16, 'intro'), sec(16, 64, 'drop'), sec(64, 96, 'outro')]
  }
  const result = await placements(markedTarget([], { songStructure }))
  expect(result.map((p) => p.start)).toEqual([16, 32])
  expect(result.map((p) => p.continuation?.bars)).toEqual([16, 8])
})

it('ignores outro positions computed against a grid that has since changed', async () => {
  const songStructure = {
    algorithmVersion: 22,
    bpm: 90,
    firstBeatMs: 0,
    barBeatOffset: 0,
    durationSec: 96,
    sections: [{ startSec: 16, endSec: 96, kind: 'outro' }]
  }
  const points = await placements(markedTarget([[16, 'Drop']], { songStructure }))
  expect(points[0].continuation).toEqual({ remainingSec: 64, bars: 32, until: 'end' })
})

it('admits a tempo-compatible phrase even when key tags are absent or far beyond the pitch limit', async () => {
  for (const [sourceKey, key] of [
    ['', ''],
    ['8A', '2A']
  ]) {
    const rows = await findLibraryBackings({
      key: sourceKey,
      bpm: 120,
      duration: 8,
      filePath: '/music/source',
      role: 'vocal',
      target: markedTarget([[16, 'Chorus']], { key }),
      limits: { pitch: 0, percent: 3 }
    })
    expect(rows?.[0]).toMatchObject({ start: 16, shift: 0 })
  }
})
