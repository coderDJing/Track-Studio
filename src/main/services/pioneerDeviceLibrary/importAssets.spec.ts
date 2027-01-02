// pnpm exec vitest run src/main/services/pioneerDeviceLibrary/importAssets.spec.ts
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { decodeStructureAudio, readPioneerCues } from 'rust_package'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '../../../shared/songBeatGridMapV2'
import { resolveSongCueTimelineSec } from '../../../shared/songCueTimeBasis'
import { resolveAudioTimeBasisOffsetMsForFile } from '../audioTimeBasisOffset'
import { loadSharedSongGridDefinition } from '../sharedSongGrid'
import { loadSharedSongHotCueDefinition } from '../sharedSongHotCues'
import { loadSharedSongMemoryCueDefinition } from '../sharedSongMemoryCues'
import { readUsbImportCues, readUsbImportMetadata, usbImportAnlzBucket } from './importAssets'
import { analyzeUsbImportSong, usbImportBeats } from './importAssets/analysis'
import { createPhrase } from './importAssets/phrase'
import { fillMpegSeekTag } from './importAssets/mpeg'
import { parseUsbAnlz } from './usbAnlzContainer'
import { decodeUsbPhraseTag } from './usbAnlzPhrase'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('../audioTimeBasisOffset', () => ({ resolveAudioTimeBasisOffsetMsForFile: vi.fn() }))
vi.mock('../sharedSongGrid', () => ({ loadSharedSongGridDefinition: vi.fn(async () => null) }))
vi.mock('../sharedSongHotCues', () => ({ loadSharedSongHotCueDefinition: vi.fn(async () => null) }))
vi.mock('../sharedSongMemoryCues', () => ({
  loadSharedSongMemoryCueDefinition: vi.fn(async () => null)
}))

const folders: string[] = []
afterEach(async () => {
  vi.clearAllMocks()
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

function audio(seconds = 2) {
  const bytes = Buffer.alloc(44 + 44100 * seconds * 4)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(2, 22)
  bytes.writeUInt32LE(44100, 24)
  bytes.writeUInt32LE(44100 * 4, 28)
  bytes.writeUInt16LE(4, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  for (let i = 44; i < bytes.length; i += 2) bytes.writeInt16LE(((i * 2977) % 65536) - 32768, i)
  return bytes
}
const audioPath = '/Contents/歌手/专辑/播放🎚️.wav'
const setUp = async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'ts-usb-asset-'))
  folders.push(folder)
  const source = path.join(folder, 'signal.wav')
  await writeFile(source, audio())
  return { folder, source, audioPath, hotCues: [], memoryCues: [], key: '8A', grid: null }
}
describe('USB import analysis', () => {
  it('keeps the library key separate from the key available when Phrase starts', async () => {
    const input = await setUp()
    await writeFile(input.source, audio(24))
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'manual'
    })
    if (!beatGridMap) throw new Error('Missing test grid')
    const result = await analyzeUsbImportSong({
      ...input,
      key: '6A',
      grid: { filePath: input.source, bpm: 120, beatGridMap }
    })
    expect(result.key).toBe('6A')
    const { sections } = parseUsbAnlz(await readFile(result.ext))
    const joint = sections.find((section) => section.kind === 'PSSI')?.bytes
    if (!joint) throw new Error('Missing test phrase')
    expect(decodeUsbPhraseTag(joint).header?.[29]).toBe(1)

    const pcm = decodeStructureAudio(input.source)
    const beats = usbImportBeats(beatGridMap, pcm.rate, pcm.samples.length / pcm.channels)
    const dsp = require('rust_package') as typeof import('rust_package')
    for (const key of ['6A', 'Gm', '6B', '']) {
      const tag = createPhrase(beats, pcm, dsp, { mode: 'existing', key }, 120)
      if (!tag) throw new Error('Missing phrase-only result')
      const minor = key === '6A' || key === 'Gm'
      expect(decodeUsbPhraseTag(tag).header?.[29]).toBe(minor ? 0 : 1)
      const differences = [...tag.keys()].filter((i) => tag[i] !== joint[i])
      expect(tag.length).toBe(joint.length)
      expect(differences).toEqual(minor ? [29] : [])
    }
  })

  it('aligns local loop endpoints and grid beats while keeping source cues in audio time', async () => {
    const input = await setUp()
    const filePath = input.source
    const grid = {
      filePath,
      timeBasisOffsetMs: 25,
      beatGridMap: createSongBeatGridMapV2FromFixedGrid({
        bpm: 120,
        firstBeatMs: 125,
        downbeatBeatOffset: 0,
        source: 'manual'
      })
    }
    const loop = {
      sec: 0.125,
      loopEndSec: 0.625,
      isLoop: true,
      loopNumerator: 1,
      loopDenominator: 1
    }
    vi.mocked(loadSharedSongGridDefinition).mockResolvedValueOnce(grid)
    vi.mocked(loadSharedSongHotCueDefinition).mockResolvedValueOnce({
      filePath,
      hotCues: [
        { slot: 0, ...loop },
        { slot: 1, ...loop, source: 'rekordbox' }
      ]
    })
    vi.mocked(loadSharedSongMemoryCueDefinition).mockResolvedValueOnce({
      filePath,
      memoryCues: [
        { ...loop, activeLoop: true, source: 'frkb-template' },
        { sec: 1, source: 'djstudio' }
      ]
    })
    const cues = await readUsbImportCues(filePath)
    expect(resolveAudioTimeBasisOffsetMsForFile).not.toHaveBeenCalled()
    expect(cues.hotCues).toMatchObject([
      { slot: 0, sec: 0.1, loopEndSec: 0.6 },
      { slot: 1, sec: 0.125, loopEndSec: 0.625 }
    ])
    expect(cues.memoryCues).toMatchObject([
      { sec: 0.1, loopEndSec: 0.6, activeLoop: true },
      { sec: 1, source: 'djstudio' }
    ])
    const result = await analyzeUsbImportSong({ ...input, ...cues, grid })
    const dat = parseUsbAnlz(await readFile(result.dat))
    const firstBeatMs = dat.sections.find((s) => s.kind === 'PQTZ')?.bytes.readUInt32BE(28)
    const { hotCues, memoryCues, error } = readPioneerCues(result.dat)
    expect(error).toBeUndefined()
    expect(firstBeatMs).toBe(100)
    expect(hotCues[0].timeSec * 1000).toBe(firstBeatMs)
    expect(memoryCues[0]).toMatchObject({
      timeSec: 0.1,
      loopTimeSec: 0.6,
      activeLoop: true,
      loopNumerator: 1,
      loopDenominator: 1
    })
    expect(resolveSongCueTimelineSec(memoryCues[0].timeSec, memoryCues[0], 25)).toBe(loop.sec)
    expect(resolveSongCueTimelineSec(memoryCues[0].loopTimeSec, memoryCues[0], 25)).toBe(
      loop.loopEndSec
    )
  })

  it('probes missing grid offsets and validates after rounding to source milliseconds', async () => {
    const { folder } = await setUp()
    const filePath = path.join(folder, 'test.mp3')
    await writeFile(filePath, Buffer.alloc(20))
    vi.mocked(resolveAudioTimeBasisOffsetMsForFile)
      .mockResolvedValueOnce(25.057)
      .mockResolvedValueOnce(25.057)
    vi.mocked(loadSharedSongMemoryCueDefinition)
      .mockResolvedValueOnce({
        filePath,
        memoryCues: [{ sec: 4.025, loopEndSec: 7.025, activeLoop: true }]
      })
      .mockResolvedValueOnce({
        filePath,
        memoryCues: [{ sec: 0.01, loopEndSec: 0.02, activeLoop: true }]
      })
    expect((await readUsbImportCues(filePath)).memoryCues).toEqual([
      { sec: 4, loopEndSec: 7, activeLoop: true }
    ])
    expect(resolveAudioTimeBasisOffsetMsForFile).toHaveBeenCalledWith(
      filePath,
      expect.objectContaining({ size: 20, mtimeMs: expect.any(Number) })
    )
    await expect(readUsbImportCues(filePath)).rejects.toThrow('Loop 终点必须晚于起点')
  })

  it('uses the stored UTF-16 path and rejects unsafe destinations', () => {
    expect(usbImportAnlzBucket(audioPath)).toBe('P06F/0001F8CD')
    for (const bad of ['D:/a.wav', '/Contents/../a.wav', '/Contents//a.wav', '/Contents/a:b.wav'])
      expect(() => usbImportAnlzBucket(bad)).toThrow()
  })
  it('accepts only a stable MPEG stream and ignores a mismatched Info header', () => {
    const mpeg = Buffer.alloc(960 * 6)
    mpeg.writeUInt32BE(0xfffbe400, 0)
    mpeg.write('Info', 36)
    for (let i = 1; i <= 5; i++) mpeg.writeUInt32BE(0xfffbe444, 960 * i)
    const pvbr = Buffer.alloc(1620)
    fillMpegSeekTag(mpeg, pvbr)
    expect(pvbr.readUInt32BE(1616)).toBe(1152 * 5)
    expect(pvbr.subarray(16, 1616).some(Boolean)).toBe(false)
    expect(() => fillMpegSeekTag(mpeg.subarray(0, 1920), pvbr)).toThrow()
  })
  it('encodes all eight waveforms, PPTH, grid, cue banks and no fake short-song phrase', async () => {
    const input = await setUp()
    const metadata = await readUsbImportMetadata(input.source)
    expect(metadata).toMatchObject({
      fileType: 11,
      length: 2,
      title: 'signal',
      hasArtwork: false,
      audio: { sampleRate: 44100, channels: 2, codec: 'pcm' }
    })
    const grid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 100,
      downbeatBeatOffset: 1,
      source: 'manual'
    })
    const result = await analyzeUsbImportSong({
      ...input,
      grid: { filePath: input.source, bpm: 120, beatGridMap: grid },
      hotCues: [
        { slot: 0, sec: 0.1 },
        { slot: 6, sec: 0.5, comment: '灯光' }
      ],
      memoryCues: [{ sec: 1, loopEndSec: 1.5, activeLoop: true }]
    })
    expect(result).toMatchObject({ bpm: 12000, beats: 4, hasPhrase: false })
    const [dat, ext, twoEx] = await Promise.all(
      [result.dat, result.ext, result.twoEx].map(
        async (file) => parseUsbAnlz(await readFile(file)).sections
      )
    )
    for (const sections of [dat, ext, twoEx]) {
      expect(sections[0].kind).toBe('PPTH')
      expect(sections[0].bytes.subarray(16).swap16().toString('utf16le')).toBe(audioPath + '\0')
    }
    expect(dat.map((s) => s.kind)).toEqual(['PPTH', 'PVBR', 'PQTZ', 'PWAV', 'PWV2', 'PCOB', 'PCOB'])
    expect(ext.map((s) => s.kind)).toEqual([
      'PPTH',
      'PWV3',
      'PCOB',
      'PCOB',
      'PCO2',
      'PCO2',
      'PQT2',
      'PWV5',
      'PWV4'
    ])
    expect(twoEx.map((s) => s.kind)).toEqual(['PPTH', 'PWV7', 'PWV6', 'PWVC', 'PVDI'])
    expect(dat[2].bytes.readUInt16BE(24)).toBe(4)
    expect(dat[2].bytes.readUInt32BE(28)).toBe(100)
    expect(dat[5].bytes.readUInt16BE(18)).toBe(1)
    expect(ext[2].bytes.readUInt16BE(18)).toBe(1)
    expect(ext[4].bytes.readUInt16BE(16)).toBe(2)
    expect(ext[5].bytes.readUInt16BE(16)).toBe(1)
    expect(ext[4].bytes.readUInt32BE(28)).toBe(88)
    expect(ext[5].bytes.length).toBe(108)
    expect(twoEx[1].bytes.readUInt32BE(16)).toBe(300)
    await expect(analyzeUsbImportSong(input)).rejects.toThrow('EEXIST')
  })
  it('does not fabricate a tempo when a short song has no grid', async () => {
    const result = await analyzeUsbImportSong(await setUp())
    expect(result).toMatchObject({ bpm: 0, beats: 0, hasPhrase: false })
    expect(parseUsbAnlz(await readFile(result.ext)).sections.some((s) => s.kind === 'PQT2')).toBe(
      false
    )
  })
  it('reads back template colors and the active loop from the exported files', async () => {
    const colors = [
      '#ff7ab6',
      '#ff4b57',
      '#ff9a3d',
      '#ffd34d',
      '#41d36f',
      '#3fd7d3',
      '#4a78ff',
      '#c26bff'
    ]
    const result = await analyzeUsbImportSong({
      ...(await setUp()),
      hotCues: [
        { slot: 1, sec: 0.1, source: 'frkb-template', color: '#305AFF' },
        { slot: 7, sec: 0.7, loopEndSec: 0.9, source: 'frkb-template', color: '#ff0000' }
      ],
      memoryCues: [
        ...colors.map((color, i) => ({ sec: (i + 1) / 10, color })),
        {
          sec: 1,
          loopEndSec: 1.5,
          activeLoop: true,
          loopNumerator: 1,
          loopDenominator: 2,
          color: '#00FF00',
          source: 'frkb-template',
          comment: '循环'
        },
        { sec: 1.8 }
      ]
    })
    const { error, hotCues, memoryCues } = readPioneerCues(result.dat)
    expect(error).toBeUndefined()
    expect(hotCues).toMatchObject([
      { slot: 1, colorIndex: 1, colorHex: '#305aff' },
      { slot: 7, isLoop: true, colorIndex: 41, colorHex: '#ff0000' }
    ])
    expect(memoryCues).toHaveLength(10)
    expect(memoryCues.slice(0, 8).map((cue) => cue.colorHex)).toEqual(colors)
    expect(memoryCues[8]).toMatchObject({
      colorIndex: 5,
      colorHex: '#41d36f',
      activeLoop: true,
      comment: '循环',
      loopNumerator: 1,
      loopDenominator: 2
    })
    expect(memoryCues[9].colorIndex).toBeUndefined()
    expect(memoryCues[9].colorHex).toBeUndefined()
  })
})
