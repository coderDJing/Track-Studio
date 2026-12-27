// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/setHealth.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridMapV2FromFixedGrid
} from '@shared/songBeatGridMapV2'
import { applyAnalysisLocks } from '@renderer/utils/analysisLockState'
import { buildSetHealthReport, checkSetHealth } from './setHealth'

vi.mock('@renderer/utils/beatGridReview', () => ({
  isGridReviewed: (song: ISongInfo) => song.setItemId === 'reviewed'
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

function song(id: string, bpm = 125): ISongInfo {
  const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
    bpm,
    firstBeatMs: 0,
    downbeatBeatOffset: 0,
    source: 'analysis'
  })
  if (!beatGridMap) throw new Error('Invalid test grid')
  return {
    setItemId: id,
    filePath: 'C:/Songs/' + id + '.wav',
    fileName: id + '.wav',
    fileFormat: 'WAV',
    cover: null,
    artist: 'Artist',
    title: 'Same title',
    album: undefined,
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: undefined,
    duration: '01:00',
    key: '8A',
    energyScore: 50,
    beatGridMap,
    songStructure: {
      formatVersion: 2,
      algorithmVersion: 32,
      source: 'algorithmic',
      durationSec: 60,
      beatGridSignature: beatGridMap.signature,
      sections: [
        {
          startSec: 0,
          endSec: 60,
          startDownbeatOrdinal: 0,
          endDownbeatOrdinal: 32,
          kind: 'groove',
          confidence: 0.6,
          energy: 0.6,
          low: 0.6,
          high: 0.4,
          novelty: 0.2
        }
      ]
    }
  }
}

const check = (songs: ISongInfo[], missing: string[] = []) =>
  buildSetHealthReport(songs, new Set(missing))

afterEach(() => {
  vi.unstubAllGlobals()
  applyAnalysisLocks([])
})

describe('SET health report', () => {
  it('requests a complete read and rejects mismatched and partial responses', async () => {
    const data = { songListUUID: 'set', scanData: [song('one')] }
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(data)
      .mockResolvedValueOnce({ ...data, songListUUID: 'another', missingWaveformItemIds: [] })
      .mockResolvedValueOnce({ ...data, missingWaveformItemIds: ['one'] })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    await expect(checkSetHealth('set')).rejects.toThrow()
    await expect(checkSetHealth('set')).rejects.toThrow()
    await expect(checkSetHealth('set')).resolves.toMatchObject({
      total: 1,
      issues: [{ id: 'one', analysis: { fields: ['Waveform'] } }]
    })
    expect(invoke).toHaveBeenCalledWith('setList:load-items', 'set', {
      healthCheck: true,
      requireComplete: true
    })
  })

  it('uses SET item identity and the first occurrence of each path, never title alone', () => {
    vi.stubGlobal('navigator', { platform: 'Win32' })
    const first = song('one')
    const copy = { ...song('three'), filePath: 'c:\\songs\\ONE.wav' }
    const again = { ...song('four'), filePath: first.filePath }
    const result = check([first, song('two'), copy, again], ['three'])
    expect(result.counts).toEqual({ duplicate: 2, analysis: 1, files: 0, tempo: 0 })
    expect(result.issues).toMatchObject([
      { id: 'three', position: 3, duplicate: 1, analysis: { fields: ['Waveform'] } },
      { id: 'four', position: 4, duplicate: 1 }
    ])
    vi.stubGlobal('navigator', { platform: 'MacIntel' })
    expect(check([first, copy]).issues).toEqual([])
    expect(check([])).toMatchObject({ total: 0, issues: [] })
    expect(() => check([first, first])).toThrow()
  })

  it('keeps pending, failed and missing files separate and never compares across them', () => {
    const pending = { ...song('online', 165), neteasePendingDownload: true, key: undefined }
    const missing = { ...song('gone', 155), fileMissing: true, beatGridMap: undefined }
    const result = check(
      [
        song('start'),
        pending,
        song('middle', 150),
        missing,
        song('end'),
        { ...pending, setItemId: 'failed', neteasePendingStatus: 'failed' }
      ],
      ['online', 'gone']
    )
    expect(result.counts).toEqual({ files: 3, tempo: 0, analysis: 0, duplicate: 0 })
    expect(result.issues.map((row) => row.files)).toEqual(['pending', 'missing', 'failed'])
  })

  it('accepts no-BPM results and ignores stale BPM tags, while showing missing locked data', () => {
    const old = {
      ...song('old'),
      bpm: 170,
      beatGridMap: undefined,
      key: ' ',
      energyScore: undefined
    }
    applyAnalysisLocks([old.filePath])
    const result = check([
      song('a'),
      old,
      song('b'),
      { ...old, key: 'F', beatGridStatus: 'no-bpm', setItemId: 'none', filePath: 'C:/none.wav' }
    ])
    expect(result.issues).toMatchObject([
      { id: 'old', analysis: { fields: ['BeatGrid', 'Key', 'Energy'], locked: true } }
    ])
    expect(result.counts.tempo).toBe(0)
  })

  it('flags energy and structure tied to another grid, without changing the track', () => {
    const track = song('new')
    const changed = {
      ...track,
      beatGridMap: song('other', 154).beatGridMap,
      energySourceGridSignature: track.beatGridMap?.signature
    }
    const saved = structuredClone(changed)
    expect(check([changed]).issues[0].analysis?.fields).toEqual(['Energy', 'Structure'])
    expect(changed).toEqual(saved)
  })

  it('uses the auto-order threshold and counts a grid review plus tempo jump only once', () => {
    const beatGridQuality: ISongInfo['beatGridQuality'] = {
      status: 'unsure',
      reason: 'drift',
      version: 'v1'
    }
    const result = check([
      song('a'),
      { ...song('b', 135), beatGridQuality },
      { ...song('reviewed', 135), beatGridQuality }
    ])
    expect(result.counts.tempo).toBe(1)
    expect(result.issues).toMatchObject([
      {
        id: 'b',
        tempo: { review: expect.stringContaining('Drift'), gap: { from: '125', to: '135' } }
      }
    ])
  })

  it('does not flag half time, double time or variable grids as jumps', () => {
    const beatGridMap = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 90, downbeatBeatOffset: 0 },
        { startSec: 32, anchorSec: 32, bpm: 110, downbeatBeatOffset: 0 }
      ],
      'manual'
    )
    if (!beatGridMap) throw new Error('Invalid variable grid')
    const dynamic = {
      ...song('dynamic'),
      beatGridMap,
      energySourceGridSignature: beatGridMap.signature
    }
    expect(
      check([song('a', 130), song('b', 65), song('c', 130), dynamic, song('d', 140)]).counts.tempo
    ).toBe(0)
  })
})
