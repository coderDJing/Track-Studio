import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { normalizeCompressor } from '../../shared/mixtapeStudioMaster'
import { startOutputStream } from './mixtapeOutputStream'

// FRKB_TEST_VST3_GAIN points to the built vst3-rs gain example.
const gain = process.env.FRKB_TEST_VST3_GAIN
vi.mock('./mixtapeVstCatalog', () => ({
  installedVst: async (uid: string) => ({ uid, file: gain }),
  vstBinary: () =>
    join(
      process.cwd(),
      'rust_package/vst-host/target/bundle',
      process.platform === 'win32' ? 'frkb-vst-host.exe' : 'frkb-vst-host'
    )
}))

const encoder = join(
  process.cwd(),
  'vendor',
  'ffmpeg',
  process.platform + '-' + process.arch,
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
)
vi.mock('../ffmpeg', () => ({
  resolveBundledFfmpegPath: () => encoder,
  ensureExecutableOnMac: () => {}
}))
vi.mock('./mixtapeStemSeparationShared', () => ({
  runProcess: (file: string, args: string[]) => execFileSync(file, args, { windowsHide: true })
}))
vi.mock('./mixtapeOutput', () => ({
  resolveOutputFilePath: (dir: string, name: string, format: string) =>
    join(dir, name + '.' + format)
}))

it.runIf(gain && existsSync(encoder))(
  'prints automation once on the summed master, before trim, across a partial final packet',
  async () => {
    const slot = {
      id: 'one',
      uid: '6E33225254224A00AA69301AF318797D',
      name: 'Gain',
      bypass: false,
      mix: 0.5,
      lanes: [
        {
          id: 0,
          points: [
            [0, 1],
            [0.9, 0.25],
            [2, 0.25]
          ] as [number, number][]
        }
      ]
    }
    const settings = {
      autoGain: false,
      limiter: false,
      vst: [slot, { ...slot, id: 'two', mix: 1 }, { ...slot, id: 'skip', bypass: true }]
    }
    const stream = await startOutputStream(
      {
        outputFilename: 'insert',
        outputPath: dir,
        outputFormat: 'wav',
        bitDepth: 32,
        trimFrames: { start: 65535, end: 65538 }
      },
      48000,
      65538
    )
    try {
      await stream.add(65535, new Float32Array([0.4, -0.3, 0.6, -0.5, 0.2, 0.1]))
      await stream.add(65536, new Float32Array([0.2, 0.1]))
      const peak = await stream.peak(settings)
      expect(peak.peak).toBeCloseTo(0.8 * 0.625 * 0.25, 6)
      expect(peak.sec).toBe(65536 / 48000)
      expect(await stream.peak(settings)).toEqual(peak)
      const target = await stream.finish(false, settings)
      const pcm = execFileSync(encoder, ['-v', 'error', '-i', target, '-f', 'f32le', '-'], {
        windowsHide: true
      })
      expect(pcm.length).toBe(24)
      ;[0.4, -0.3, 0.8, -0.4, 0.2, 0.1].forEach((v, i) =>
        expect(pcm.readFloatLE(i * 4)).toBeCloseTo(v * 0.625 * 0.25, 6)
      )
    } finally {
      await stream.close()
    }
  }
)

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mixtape-stream-test-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('measures master gain after compressor makeup without leaking excluded peaks or limiter boost', async () => {
  const settings = {
    autoGain: false,
    limiter: false,
    limitGain: 20,
    compressor: normalizeCompressor({ enabled: true, makeup: 6, ratio: 1 })
  }
  const dest = {
    outputPath: dir,
    outputFormat: 'wav' as const,
    outputFilename: 'gain',
    masterGainDb: 6,
    trimFrames: { start: 1, end: 3 }
  }
  const stream = await startOutputStream(dest, 48000, 4)
  try {
    await stream.add(0, new Float32Array([1, -1, 0.1, 0.1, 0.1, -0.5, 0.9, 0.8]))
    const { peak, sec } = await stream.peak(settings)
    expect(peak).toBeCloseTo(0.5 * 10 ** (12 / 20), 5)
    expect(sec).toBe(2 / 48000)
  } finally {
    await stream.close()
  }
  for (const n of [NaN, Infinity, 13, -25])
    await expect(startOutputStream({ ...dest, masterGainDb: n }, 48000, 4)).rejects.toThrow(
      'MIXTAPE_INVALID_OUTPUT'
    )
})

it('sums overlapping voices before measuring the peak and preserves the exact frame across disk blocks', async () => {
  const rate = 48000,
    at = 65535
  const mix = await startOutputStream(
    { outputPath: dir, outputFormat: 'wav', outputFilename: 'mix' },
    rate,
    at + 8
  )
  try {
    await mix.add(at, new Float32Array([0.8, -0.6, 0.9, -0.7, 0.2, 0.3]))
    await mix.add(at + 1, new Float32Array([0.5, -0.7, -0.2, -0.3]))
    const { peak, sec } = await mix.peak()
    expect(peak).toBeCloseTo(1.4)
    expect(sec).toBe((at + 1) / rate)
    await expect(mix.add(at, new Float32Array([0, 0]))).rejects.toThrow()
  } finally {
    await mix.close()
  }
  expect(await readdir(dir)).toEqual([])
})
it('abandons a partial file on cancellation and rejects a block outside the master', async () => {
  const mix = await startOutputStream(
    { outputPath: dir, outputFormat: 'mp3', outputFilename: 'mix' },
    48000,
    128
  )
  try {
    await expect(mix.add(127, new Float32Array(4))).rejects.toThrow()
    await mix.add(1, new Float32Array([0.4, 0.2]))
    mix.abort()
    await expect(mix.peak()).rejects.toThrow('mixtape.outputCancelled')
  } finally {
    await mix.close()
  }
  expect(await readdir(dir)).toEqual([])
})

it('excludes limiter preroll from the peak scan and validates trim bounds', async () => {
  const destination = {
    outputPath: dir,
    outputFormat: 'flac' as const,
    outputFilename: 'test',
    trimFrames: { start: 1, end: 3 }
  }
  await expect(startOutputStream(destination, 48000, 2)).rejects.toThrow('MIXTAPE_INVALID_OUTPUT')
  const stream = await startOutputStream(destination, 48000, 4)
  try {
    await stream.add(0, new Float32Array([1, 1, 0.2, 0.1, 0.6, 0, 1.5, 1.5]))
    const { peak, sec } = await stream.peak()
    expect(peak).toBeCloseTo(0.6)
    expect(sec).toBe(2 / 48000)
  } finally {
    await stream.close()
  }
})

it.runIf(existsSync(encoder))(
  'exports the exact limited master frames as 24-bit FLAC',
  async () => {
    const frames = 96000
    const trim = { start: 45133, end: 79542 }
    const samples = Float32Array.from(
      { length: frames * 2 },
      (_, i) => Math.sin(i / 43) * (i < trim.start * 2 ? 1.4 : 0.6)
    )
    async function encode(format: 'wav' | 'flac') {
      const stream = await startOutputStream(
        {
          outputPath: dir,
          outputFilename: 'master',
          outputFormat: format,
          bitDepth: 24,
          trimFrames: format === 'flac' ? trim : undefined
        },
        48000,
        frames
      )
      try {
        await stream.add(0, samples.subarray(0, 96000))
        await stream.add(48000, samples.subarray(96000))
        await stream.peak()
        const path = await stream.finish('studio')
        if (format === 'flac') {
          const info = readFileSync(path).readBigUInt64BE(18)
          expect(Number((info >> 36n) & 31n) + 1).toBe(24)
        }
        return execFileSync(encoder, ['-v', 'error', '-i', path, '-f', 's24le', '-'], {
          windowsHide: true
        })
      } finally {
        await stream.close()
      }
    }
    const full = await encode('wav')
    const part = await encode('flac')
    expect(part.length).toBe((trim.end - trim.start) * 6)
    expect(part.equals(full.subarray(trim.start * 6, trim.end * 6))).toBe(true)
  }
)

it.runIf(existsSync(encoder))(
  'exports a 1080p MP4 video with live waveform and ASS chapter overlay',
  async () => {
    const rate = 48000
    const frames = 24000
    const samples = Float32Array.from({ length: frames * 2 }, (_, i) => Math.sin(i / 28) * 0.4)
    const stream = await startOutputStream(
      {
        outputPath: dir,
        outputFilename: 'friday-night-video',
        outputFormat: 'mp4',
        chapters: [
          { title: 'Opening Track', artist: 'DJ One', startSec: 0 },
          { title: 'Second Anthem', artist: 'DJ Two', startSec: 0.25 }
        ]
      },
      rate,
      frames
    )
    try {
      await stream.add(0, samples)
      await stream.peak()
      const mp4Path = await stream.finish('studio')
      expect(mp4Path.endsWith('.mp4')).toBe(true)
      const bytes = readFileSync(mp4Path)
      expect(bytes.length).toBeGreaterThan(2048)
      expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
    } finally {
      await stream.close()
    }
  }
)

it.runIf(existsSync(encoder))(
  'exports a 9:16 portrait spectrum MP4 video with cover artwork and blurred backdrop',
  async () => {
    const rate = 48000
    const frames = 24000
    const coverPng = join(dir, 'cover.png')
    execFileSync(
      encoder,
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x2563eb:s=64x64:d=1',
        '-frames:v',
        '1',
        coverPng
      ],
      { windowsHide: true }
    )
    const samples = Float32Array.from({ length: frames * 2 }, (_, i) => Math.sin(i / 22) * 0.45)
    const stream = await startOutputStream(
      {
        outputPath: dir,
        outputFilename: 'reels-set',
        outputFormat: 'mp4',
        videoOptions: { aspect: '9:16', visualizer: 'spectrum' },
        videoCoverSources: [{ startSec: 0, filePath: coverPng }],
        chapters: [{ title: 'Portrait Track', artist: 'DJ Reels', startSec: 0 }]
      },
      rate,
      frames
    )
    try {
      await stream.add(0, samples)
      await stream.peak()
      const mp4Path = await stream.finish('studio')
      const bytes = readFileSync(mp4Path)
      expect(bytes.length).toBeGreaterThan(2048)
      expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
    } finally {
      await stream.close()
    }
  }
)

it.runIf(existsSync(encoder))(
  'exports aligned Deck A, Deck B, and Samples multi-track bus WAV files into -stems folder',
  async () => {
    const rate = 48000
    const frames = 2400
    const deckA = Float32Array.from({ length: frames * 2 }, (_, i) => Math.sin(i / 20) * 0.3)
    const deckB = Float32Array.from({ length: frames * 2 }, (_, i) => Math.cos(i / 15) * 0.25)
    const samplesBus = Float32Array.from({ length: frames * 2 }, (_, i) => (i % 4 === 0 ? 0.2 : 0))
    const stream = await startOutputStream(
      {
        outputPath: dir,
        outputFilename: 'multitrack-set',
        outputFormat: 'wav',
        bitDepth: 24,
        exportBuses: true
      },
      rate,
      frames
    )
    try {
      await stream.add(0, deckA, 'deckA')
      await stream.add(0, deckB, 'deckB')
      await stream.add(0, samplesBus, 'samples')
      await stream.peak()
      const wavPath = await stream.finish(false)
      const busDir = wavPath.replace(/\.wav$/i, '-stems')
      const files = (await readdir(busDir)).sort()
      expect(files).toEqual(['01-Deck-A.wav', '02-Deck-B.wav', '03-Samples.wav'])
      for (const name of files) {
        const buf = readFileSync(join(busDir, name))
        expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF')
      }
    } finally {
      await stream.close()
    }
  }
)

it.runIf(existsSync(encoder))(
  'exports aligned 4-Stem buses (Vocals / Drums / Bass / Inst) without double-summing master',
  async () => {
    const rate = 48000
    const frames = 2400
    const tone = Float32Array.from({ length: frames * 2 }, (_, i) => Math.sin(i / 18) * 0.2)
    const stream = await startOutputStream(
      {
        outputPath: dir,
        outputFilename: 'four-stem-set',
        outputFormat: 'wav',
        bitDepth: 24,
        exportStemBuses: true
      },
      rate,
      frames
    )
    try {
      await stream.add(0, tone)
      await stream.add(0, tone, 'vocal', true)
      await stream.add(0, tone, 'drums', true)
      await stream.add(0, tone, 'bass', true)
      await stream.add(0, tone, 'inst', true)
      const { peak } = await stream.peak()
      // busOnly writes must not double-sum into master
      expect(peak).toBeCloseTo(0.2, 2)
      const wavPath = await stream.finish(false)
      const busDir = wavPath.replace(/\.wav$/i, '-stems')
      expect((await readdir(busDir)).sort()).toEqual([
        '04-Vocals.wav',
        '05-Drums.wav',
        '06-Bass.wav',
        '07-Inst.wav'
      ])
    } finally {
      await stream.close()
    }
  }
)
