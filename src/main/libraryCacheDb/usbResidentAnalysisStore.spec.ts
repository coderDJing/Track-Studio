import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { log } from '../log'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import type { ISongInfo } from '../../types/globals'
import {
  buildUsbResidentContext,
  clearUsbResidentEntryForReanalysis,
  clearUsbResidentRoot,
  flushAndEvictUsbResidentRoot,
  flushUsbResidentRoot,
  loadUsbResidentEntry,
  loadUsbResidentWaveform,
  summarizeUsbResidentRoot,
  upsertUsbResidentEntry,
  upsertUsbResidentWaveform,
  verifyUsbResidentRoot
} from './usbResidentAnalysisStore'

const tempDirs: string[] = []

const makeTempUsbRoot = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-resident-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.restoreAllMocks()
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    await flushAndEvictUsbResidentRoot(dir).catch(() => {})
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
})

describe('USB-resident .frkb/analysis store', () => {
  it('preserves the manifest and waveform when stat fails or the manifest is corrupt', async () => {
    const root = await makeTempUsbRoot()
    const analysis = path.join(root, '.frkb', 'analysis')
    const manifest = path.join(analysis, 'manifest.json')
    const waveform = path.join(analysis, 'waveforms', 'keep.wf')
    await fs.mkdir(path.dirname(waveform), { recursive: true })
    await fs.writeFile(waveform, 'keep')
    await fs.writeFile(manifest, '{"version":1,"entries":{}}')
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    const denied = Object.assign(new Error('denied /private/file'), { code: 'EACCES' })
    vi.spyOn(fs, 'stat').mockRejectedValueOnce(denied)
    await verifyUsbResidentRoot(root)
    expect(error).toHaveBeenCalledWith(
      '[usb-analysis:stat-manifest]',
      expect.stringContaining('EACCES')
    )
    expect(await fs.readFile(waveform, 'utf8')).toBe('keep')
    await fs.writeFile(manifest, '{"version":1}')
    await verifyUsbResidentRoot(root)
    const context = buildUsbResidentContext(root, path.join(root, 'test.mp3'))!
    expect(
      await clearUsbResidentEntryForReanalysis(
        context,
        { size: 1, mtimeMs: 1 },
        { beatGrid: true },
        true
      )
    ).toBe(false)
    await flushUsbResidentRoot(root)
    expect(error).toHaveBeenCalledWith('[usb-analysis:read-manifest]', expect.any(String))
    expect(await fs.readFile(manifest, 'utf8')).toBe('{"version":1}')
    expect(await fs.readFile(waveform, 'utf8')).toBe('keep')
  })

  it('persists analysis & waveform on the USB drive, tolerates FAT32 2s mtime jitter, and reloads across stick swaps', async () => {
    const root = await makeTempUsbRoot()
    const audioPath = path.join(root, 'Contents', 'Artist', 'Track.mp3')
    await fs.mkdir(path.dirname(audioPath), { recursive: true })
    await fs.writeFile(audioPath, 'dummy-audio-bytes')
    const stat = await fs.stat(audioPath)

    const ctx = buildUsbResidentContext(root, audioPath)!
    expect(ctx.relativePath).toBe('Contents/Artist/Track.mp3')

    const info = {
      filePath: audioPath,
      fileName: 'Track.mp3',
      fileFormat: 'MP3',
      cover: null,
      title: 'Track',
      artist: 'Artist',
      album: undefined,
      duration: '03:00',
      genre: undefined,
      label: undefined,
      bitrate: 320,
      container: 'MP3',
      key: 'Am',
      bpm: 128,
      beatGridMap: createSongBeatGridMapV2FromFixedGrid({
        bpm: 128,
        firstBeatMs: 120,
        downbeatBeatOffset: 0
      })!,
      analysisOnly: true
    } satisfies ISongInfo

    expect(
      await upsertUsbResidentEntry(ctx, { size: stat.size, mtimeMs: stat.mtimeMs }, info)
    ).toBe(true)
    const band = {
      left: new Uint8Array([10, 20, 30, 40]),
      right: new Uint8Array([10, 20, 30, 40]),
      peakLeft: new Uint8Array([15, 25, 35, 45]),
      peakRight: new Uint8Array([15, 25, 35, 45])
    }
    expect(
      await upsertUsbResidentWaveform(
        ctx,
        { size: stat.size, mtimeMs: stat.mtimeMs },
        {
          sampleRate: 44100,
          step: 441,
          duration: 2,
          bands: { low: band, mid: band, high: band, all: band }
        }
      )
    ).toBe(true)
    await flushUsbResidentRoot(root)

    // FAT32 2 秒以内的时间戳抖动仍命中
    const loaded = await loadUsbResidentEntry(ctx, {
      size: stat.size,
      mtimeMs: stat.mtimeMs + 1500
    })
    expect(loaded?.info.key).toBe('Am')
    expect(loaded?.hasWaveform).toBe(true)
    const wf = await loadUsbResidentWaveform(ctx, { size: stat.size, mtimeMs: stat.mtimeMs })
    expect(wf?.duration).toBe(2)

    const summary = await summarizeUsbResidentRoot(root)
    expect(summary.count).toBe(1)
    expect(summary.bytes).toBeGreaterThan(20)

    // 模拟同一挂载点换了另一块没有 .frkb/analysis 的 U 盘：内存缓存必须自动失效，不串盘
    await fs.rm(path.join(root, '.frkb'), { recursive: true, force: true })
    expect(await loadUsbResidentEntry(ctx, { size: stat.size, mtimeMs: stat.mtimeMs })).toBeNull()
  })

  it('prunes missing tracks, orphan waveform files and clearUsbResidentRoot wipes .frkb/analysis', async () => {
    const root = await makeTempUsbRoot()
    const keepAudio = path.join(root, 'Engine Library', 'Music', 'Keep.mp3')
    const goneAudio = path.join(root, 'Engine Library', 'Music', 'Gone.mp3')
    await fs.mkdir(path.dirname(keepAudio), { recursive: true })
    await fs.writeFile(keepAudio, 'keep-bytes')
    await fs.writeFile(goneAudio, 'gone-bytes')

    const keepStat = await fs.stat(keepAudio)
    const goneStat = await fs.stat(goneAudio)
    const keepCtx = buildUsbResidentContext(root, keepAudio)!
    const goneCtx = buildUsbResidentContext(root, goneAudio)!

    await clearUsbResidentEntryForReanalysis(
      keepCtx,
      { size: keepStat.size, mtimeMs: keepStat.mtimeMs },
      { beatGrid: true },
      true
    )
    await clearUsbResidentEntryForReanalysis(
      goneCtx,
      { size: goneStat.size, mtimeMs: goneStat.mtimeMs },
      { key: true },
      false
    )
    await flushUsbResidentRoot(root)

    // 制造孤立 .wf 和残留 .tmp，并删掉 Gone.mp3
    const wfDir = path.join(root, '.frkb', 'analysis', 'waveforms')
    await fs.mkdir(wfDir, { recursive: true })
    await fs.writeFile(path.join(wfDir, 'orphan.wf'), 'x')
    await fs.writeFile(path.join(wfDir, 'stale.tmp'), 'x')
    for (const name of ['stale.tmp', 'orphan.wf']) await fs.utimes(path.join(wfDir, name), 1, 1)
    await fs.writeFile(path.join(wfDir, 'active.tmp'), 'staging')
    await fs.rm(goneAudio)

    const verified = await verifyUsbResidentRoot(root)
    expect(verified.removed).toBe(1)
    expect(await fs.readdir(wfDir)).toEqual(['active.tmp'])
    expect(
      (await loadUsbResidentEntry(keepCtx, { size: keepStat.size, mtimeMs: keepStat.mtimeMs }))
        ?.info.externalBeatGridPreference
    ).toBe('frkb-manual')

    const cleared = await clearUsbResidentRoot(root)
    expect(cleared.removed).toBe(1)
    expect((await summarizeUsbResidentRoot(root)).count).toBe(0)
  })
})

describe('shared USB manifest publication', () => {
  it.each(['independent', 'same-track', 'broken'] as const)(
    'handles %s changes while a flush is pending',
    async (kind) => {
      const root = await makeTempUsbRoot()
      const file = path.join(root, '.frkb/analysis/manifest.json')
      await fs.mkdir(path.dirname(file), { recursive: true })
      const make = (name: string, score: number) => ({
        relativePath: name,
        size: 25,
        mtimeMs: 123,
        updatedAtMs: 3,
        info: { filePath: '', fileName: name, energyScore: score }
      })
      const original = make('a.wav', 52)
      const write = (entries: Record<string, unknown>) =>
        fs.writeFile(file, JSON.stringify({ version: 1, entries }))
      await write({ 'a.wav': original })
      const ctx = buildUsbResidentContext(root, path.join(root, 'a.wav'))!
      const external = kind === 'independent' ? 'b.wav' : 'a.wav'
      await upsertUsbResidentEntry(ctx, original, {
        ...original.info,
        title: undefined,
        artist: undefined,
        album: undefined,
        genre: undefined,
        label: undefined,
        bitrate: undefined,
        container: undefined,
        fileFormat: 'WAV',
        duration: '03:00',
        cover: null,
        energyScore: 73
      })
      vi.spyOn(log, 'error').mockImplementation(() => {})
      if (kind === 'broken') await fs.writeFile(file, '{')
      else await write({ 'a.wav': original, [external]: make(external, 84) })
      expect(await flushUsbResidentRoot(root)).toBe(kind === 'independent')
      const raw = await fs.readFile(file, 'utf8')
      if (kind === 'broken') expect(raw).toBe('{')
      else {
        expect(JSON.parse(raw).entries[external].info.energyScore).toBe(84)
        if (kind === 'independent')
          expect(JSON.parse(raw).entries['a.wav'].info.energyScore).toBe(73)
      }
    }
  )
})
