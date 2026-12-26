import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { encodeInterleavedPcmToWavBytes } from '@shared/audioEditPcm'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import '../nativeModuleSetup'
import { registerSongEditHandlers } from './songEditHandlers'
import type { DecodeAudioResult } from 'rust_package'

type Result = { outputFilePath: string; outputKey: string; originalSnapshotPath?: string }
const fixture = vi.hoisted(() => ({
  root: '',
  handlers: new Map<string, (event: unknown, payload: unknown) => Promise<Result>>(),
  updateKey: vi.fn(async () => true),
  decode: vi.fn((file: string) => decode(file)),
  saveHotCues: vi.fn()
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => fixture.root },
  ipcMain: {
    handle: (name: string, handler: (event: unknown, payload: unknown) => Promise<Result>) =>
      fixture.handlers.set(name, handler)
  }
}))
vi.mock('../store', () => ({
  default: {
    get databaseDir() {
      return fixture.root
    }
  }
}))
vi.mock('../coreLibraries', () => ({ getCoreFsDirName: (name: string) => name }))
vi.mock('../utils', () => ({ resolveLibraryPath: (absPath: string) => ({ absPath }) }))
vi.mock('../libraryCacheDb', () => ({ updateSongCacheKey: fixture.updateKey }))
vi.mock('../services/keyAnalysis/songCacheEntryPersistence', () => ({
  ensureSongCacheEntry: vi.fn()
}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../services/childProcessRegistry', () => ({ registerChildProcess: vi.fn() }))
vi.mock('../services/playlistTrackNumbers', () => ({ setSongListTrackNumbersByOrder: vi.fn() }))
vi.mock('../services/trackVersions', () => ({
  recordTrackVersion: vi.fn(),
  listTrackVersions: vi.fn()
}))
vi.mock('../services/sharedSongHotCues', () => ({
  loadSharedSongHotCueDefinition: vi.fn(),
  persistSharedSongHotCueDefinition: fixture.saveHotCues
}))
vi.mock('../services/sharedSongMemoryCues', () => ({
  loadSharedSongMemoryCueDefinition: vi.fn(),
  persistSharedSongMemoryCueDefinition: vi.fn()
}))
vi.mock('../mixtapeDb', () => ({
  upsertMixtapeItemHotCuesByFilePath: vi.fn(),
  upsertMixtapeItemMemoryCuesByFilePath: vi.fn()
}))
vi.mock('../services/songHotCueEvents', () => ({ emitSongHotCuesUpdated: vi.fn() }))
vi.mock('../services/songMemoryCueEvents', () => ({ emitSongMemoryCuesUpdated: vi.fn() }))
vi.mock('../cloudSyncScheduler', () => ({ scheduleCuratedLibrarySyncIfUnderCurated: vi.fn() }))
vi.mock('../services/audioDecodePool', () => ({
  decodeAudioShared: fixture.decode
}))

const localRequire = createRequire(import.meta.url)
const rate = 48000
function decode(file: string): DecodeAudioResult {
  return localRequire('rust_package').decodeAudioFileNativePcm(file, null, null, rate, 1)
}
function expectTone(file: string, hz: number, seconds = 2) {
  const decoded = decode(file)
  expect(decoded.totalFrames).toBe(rate * seconds)
  const data = decoded.pcmData
  let crossings = 0
  for (let i = rate / 2; i < rate + rate / 2; i++) {
    if (data.readFloatLE(i * 4) > 0 && data.readFloatLE((i - 1) * 4) <= 0) crossings++
  }
  expect(Math.abs(crossings - hz)).toBeLessThan(2)
}

describe('song-edit:commit with pitch', () => {
  let source = ''
  let original: Buffer
  const sessionId = 'pitch-test-session'
  const commit = (
    target: 'overwrite' | 'new-version',
    pitchSemitones: number,
    seconds = 2,
    hotCues?: { slot: number; sec: number }[]
  ) =>
    fixture.handlers.get('song-edit:commit')!(null, {
      sessionId,
      sourceFilePath: source,
      sourceKey: 'A',
      listRoot: path.dirname(source),
      title: 'Tone',
      clips: [{ sourceStartSec: 0, sourceEndSec: seconds }],
      identityTimeline: seconds === 2,
      beforeCues: { hotCues: [], memoryCues: [] },
      hotCues,
      target,
      pitchSemitones
    })

  beforeAll(async () => {
    fixture.root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-pitch-test-'))
    const list = path.join(fixture.root, 'library', 'FilterLibrary', 'set')
    await fs.mkdir(list, { recursive: true })
    const wav = path.join(fixture.root, 'tone.wav')
    source = path.join(list, 'Tone.flac')
    const pcm = Float32Array.from(
      { length: rate * 2 },
      (_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / rate)
    )
    await fs.writeFile(wav, encodeInterleavedPcmToWavBytes(pcm, rate, 1))
    execFileSync(resolveBundledFfmpegPath(), [
      '-loglevel',
      'error',
      '-i',
      wav,
      '-metadata',
      'initialkey=A',
      '-metadata',
      'artist=Fixture Artist',
      source
    ])
    original = await fs.readFile(source)
    registerSongEditHandlers()
  })

  afterAll(async () => {
    if (fixture.root) await fs.rm(fixture.root, { recursive: true, force: true })
  })

  it('writes the shifted waveform and key in a new version, and always renders overwrites from the session source', async () => {
    const version = await commit('new-version', 12)
    expect(version.outputFilePath).not.toBe(source)
    expectTone(version.outputFilePath, 880)
    expect(await fs.readFile(source)).toEqual(original)

    const first = await commit('overwrite', 2)
    expectTone(source, 493.88)
    expect(first.outputKey).toBe('B')
    expect(fixture.updateKey).toHaveBeenCalledWith(
      path.dirname(source),
      source,
      'B',
      expect.any(Number)
    )
    expect(await fs.readFile(first.originalSnapshotPath!)).toEqual(original)
    const tags = execFileSync(
      resolveBundledFfmpegPath(),
      ['-loglevel', 'error', '-i', source, '-f', 'ffmetadata', '-'],
      { encoding: 'utf8' }
    )
    expect(tags).toMatch(/initialkey=B/i)
    expect(tags).toMatch(/artist=Fixture Artist/i)

    const decodes = fixture.decode.mock.calls.length
    const hotCue = { slot: 0, sec: 0.25 }
    const cueOnly = await commit('overwrite', 2, 2, [hotCue])
    expect(cueOnly.outputKey).toBe('B')
    expect(fixture.decode).toHaveBeenCalledTimes(decodes)
    expect(fixture.saveHotCues).toHaveBeenCalledWith({
      filePath: source,
      hotCues: [expect.objectContaining(hotCue)]
    })

    await commit('overwrite', -1)
    expectTone(source, 415.3)
    await commit('overwrite', 0)
    expectTone(source, 440)
    expect(fixture.updateKey).toHaveBeenLastCalledWith(
      path.dirname(source),
      source,
      'A',
      expect.any(Number)
    )
    const cropped = await commit('new-version', -12, 1.75)
    expectTone(cropped.outputFilePath, 220, 1.75)
    expect(
      (await fs.readdir(path.dirname(source))).every((name) => !name.startsWith('.frkb-'))
    ).toBe(true)
  }, 30000)
})
