// pnpm exec vitest run scripts/lib/songEnergyAudit.spec.ts
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '../../src/shared/songBeatGridMapV2'
import { auditEnergyLibrary, auditInput, sampleEnergyControls } from './songEnergyAudit'
import { assertEnergyAuditParity } from './songEnergyAuditParity'
import * as controls from './songEnergyAuditControls'
import * as comparison from './songEnergyComparison'
import {
  changeSummary,
  conditions,
  controlSummary,
  distribution,
  energyPairs,
  reportEnergyAudit
} from './songEnergyAuditReport'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'energy-audit-')))
const list = join('library', 'FilterLibrary')
mkdirSync(join(root, list), { recursive: true })
const map = createSongBeatGridMapV2FromFixedGrid({
  bpm: 120,
  firstBeatMs: 1035,
  downbeatBeatOffset: 0
})
function fixture(file: string, data: string) {
  const path = join(root, list, file)
  writeFileSync(path, data)
  const { mtimeMs, size } = statSync(path)
  return {
    list_root: list,
    file_path: file,
    size,
    mtime_ms: mtimeMs,
    info_json: JSON.stringify({
      genre: ' Techno ',
      title: 'Example | <test>',
      beatGridMap: map,
      energyScore: 100
    })
  }
}
const a = fixture('one', 'a')
const b = fixture('two', 'b')

afterAll(() => {
  for (const file of [a, b]) unlinkSync(join(root, list, file.file_path))
  rmdirSync(join(root, list))
  rmdirSync(join(root, 'library'))
  rmdirSync(root)
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('library energy audit', () => {
  it('projects the cached beat, excludes unrelated files and rejects stale or malformed references', () => {
    expect(auditInput(root, a)).toMatchObject({
      genre: 'Techno',
      grid: { bpm: 120, firstBeatMs: 35 }
    })
    expect(auditInput(root, { ...a, size: 2 })).toBe('staleOrMissing')
    expect(auditInput(root, { ...a, mtime_ms: a.mtime_ms - 10 })).toBe('staleOrMissing')
    expect(auditInput(root, { ...a, info_json: '{' })).toBe('invalidCache')
    for (const path of [
      '../../other',
      '../RecycleBin/one',
      'test/one',
      'review/one',
      'sealed-intake/one'
    ]) {
      expect(auditInput(root, { ...a, file_path: path })).toBe('outOfScope')
    }
    for (const change of [{ anchorSec: null }, { bpm: 1e9 }, { downbeatBeatOffset: null }]) {
      const info_json = JSON.stringify({
        beatGridMap: { ...map, clips: [{ ...map?.clips[0], ...change }] }
      })
      expect(auditInput(root, { ...a, info_json })).toBe('invalidGrid')
    }
  })

  it('deduplicates both the files and decoded PCM while keeping an unpaired original', async () => {
    const pcm = Float32Array.from({ length: 32000 * 8 }, (_, i) => 0.25 * Math.sin(i * 0.025))
    const decode = vi.spyOn(comparison, 'decodeEnergyPcm').mockReturnValue(pcm)
    const compare = comparison.compareSongEnergy
    vi.spyOn(comparison, 'compareSongEnergy')
      .mockImplementationOnce(compare)
      .mockRejectedValueOnce(new comparison.UnscoredEnergyError('unscored'))
    const different = { ...a, info_json: a.info_json.replace('1.035', '1.036') }
    const result = await auditEnergyLibrary(root, [a, a, different, b])
    expect(result.inventory.skipped).toEqual({
      duplicateFile: 1,
      duplicateFileOtherGrid: 1,
      duplicatePcm: 1
    })
    expect(decode).toHaveBeenCalledTimes(2)
    expect(result.tracks).toHaveLength(1)
    expect(result.tracks[0].lowCut).toBeNull()
    expect(result.tracks[0].v19.energy).not.toBe(100)
    expect(result.tracks[0].missing).toBe(1)
    const report = reportEnergyAudit(result)
    expect(report).toContain('没有成对完成')
    expect(report).toContain('Example &#124; &#60;test&#62;')
    expect(report).not.toContain('NaN')
  })

  it('does not silently convert dynamic grids into fixed grids', async () => {
    const pcm = Float32Array.from({ length: 32000 * 10 }, (_, i) => 0.25 * Math.sin(i * 0.025))
    vi.spyOn(comparison, 'decodeEnergyPcm').mockReturnValue(pcm)
    const beatGridMap = {
      ...map,
      clips: [map?.clips[0], { startSec: 5, anchorSec: 5, bpm: 124, downbeatBeatOffset: 0 }]
    }
    const missingOffset = { ...a, info_json: JSON.stringify({ beatGridMap }) }
    const valid = { ...a, info_json: JSON.stringify({ beatGridMap, timeBasisOffsetMs: 0 }) }
    const result = await auditEnergyLibrary(root, [missingOffset, valid])
    expect(result.inventory.skipped).toEqual({ invalidOffset: 1 })
    expect(result.tracks[0]).toMatchObject({ dynamic: true, clips: [], missing: 0 })
    expect(result.tracks[0].audioGridSignature).toBeTruthy()
    expect(result.tracks[0].fixedGainEnergy).toEqual(expect.any(Number))
  })

  it('ignores only runtime when comparing complete audits, including per-clip kick evidence', async () => {
    const pcm = Float32Array.from({ length: 32000 * 8 }, (_, i) => 0.25 * Math.sin(i * 0.025))
    vi.spyOn(comparison, 'decodeEnergyPcm').mockReturnValue(pcm)
    const scores = () =>
      Object.fromEntries(
        ['baseline', ...Object.keys(conditions)].map((key) => [
          key,
          { energy: 67, drive: 65, groove: 51, floor: 62, confidence: 80, kick: 22.75 }
        ])
      )
    vi.spyOn(controls, 'runEnergyControls').mockResolvedValue({
      startSec: 0,
      durationSec: 8,
      previous: scores(),
      observations: scores()
    })
    const before = await auditEnergyLibrary(root, [a])
    const after = structuredClone(before)
    const track = after.tracks[0]
    track.v19.elapsedMs += 100
    track.lowCut!.v18.elapsedMs += 5
    expect(assertEnergyAuditParity(before, after)).toEqual({ tracks: 1, clips: 1, controls: 12 })
    track.clips[0].observations.kickCut.kick += 1e-8
    expect(() => assertEnergyAuditParity(before, after)).toThrow('分析结果发生变化')
    const changed = structuredClone(before)
    changed.tracks[0].gridSignature += '-other'
    expect(() => assertEnergyAuditParity(before, changed)).toThrow('曲目身份')
    delete track.clips[0].previous.padding
    expect(() => assertEnergyAuditParity(after, after)).toThrow('基线缺少有效观察值')
    expect(() => assertEnergyAuditParity(before, { ...after, tracks: [] })).toThrow('审计输入')
  })

  it('uses disjoint regions, preserving absolute beat phase and source time', async () => {
    const observe = vi.spyOn(controls, 'runEnergyControls').mockResolvedValue({
      startSec: 1,
      durationSec: 64,
      observations: {},
      previous: {}
    })
    const pcm = new Float32Array(3 * 32000 * 65 + 12000)
    const result = await sampleEnergyControls(pcm, { bpm: 120, firstBeatMs: 35 })
    expect(result.clips.map((c) => c.startSec)).toEqual([1, 66.125, 131.25])
    expect(observe.mock.calls.map(([, grid]) => grid.firstBeatMs)).toEqual([35, 410, 285])
    expect(observe.mock.calls.every(([samples]) => samples.length === pcm.length / 3)).toBe(true)
  })
})

describe('energy audit aggregation', () => {
  it('keeps signed changes separate from sensitivity and counts unordered pairs once', () => {
    expect(energyPairs([70, 70, 72, 73])).toEqual({ total: 6, tied: 1, close: 4 })
    expect(distribution([80, 60, 70, 90])).toMatchObject({ p10: 63, median: 75, p90: 87 })
    expect(changeSummary([-4, 0, 4])).toMatchObject({
      mean: 0,
      meanAbs: 2.67,
      down: 1,
      same: 1,
      up: 1
    })
    expect(() => distribution([])).toThrow()
    expect(() => energyPairs([NaN])).toThrow()
  })

  it('pairs every intervention with the baseline from the same version and excerpt', () => {
    const observation = (energy: number) => ({
      energy,
      drive: 50,
      groove: 50,
      floor: 50,
      kick: 50,
      confidence: 50
    })
    const group = (base: number, shift: number) => ({
      baseline: observation(base),
      lowCut: observation(base + shift)
    })
    const clips = [
      { startSec: 0, durationSec: 64, observations: group(80, 3), previous: group(60, -1) },
      { startSec: 80, durationSec: 64, observations: group(65, 1), previous: group(85, 1) }
    ]
    expect(controlSummary(clips, 'lowCut', 'energy')).toMatchObject({
      v18: { mean: 0, meanAbs: 1, up: 1, down: 1 },
      v19: { mean: 2, meanAbs: 2, up: 2, down: 0 }
    })
  })
})
