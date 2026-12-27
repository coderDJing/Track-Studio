// pnpm exec vitest run src/shared/usbCompatibilityRules
import { describe, expect, it } from 'vitest'
import {
  checkDrive,
  checkTrack,
  devices,
  validFirmware,
  type AudioFacts,
  type DriveFacts
} from './index'

const player = (id: string) => {
  const found = devices.find((x) => x.id === id)
  if (!found) throw new Error(id)
  return found
}
const mp3: AudioFacts = {
  codec: 'mp3',
  container: 'mp3',
  extension: 'mp3',
  bitrate: 320,
  channels: 2,
  sampleRate: 44100
}
const wav: AudioFacts = {
  codec: 'pcm',
  container: 'wav',
  extension: 'wav',
  channels: 2,
  sampleRate: 44100,
  bitDepth: 24
}
const flac: AudioFacts = { ...wav, codec: 'flac', container: 'flac', extension: 'flac' }
const aac: AudioFacts = {
  ...mp3,
  codec: 'aac',
  container: 'mp4',
  extension: 'm4a',
  aacProfile: 'AAC LC'
}
const alac: AudioFacts = { ...wav, codec: 'alac', container: 'mp4', extension: 'm4a' }
const normal: DriveFacts = {
  fileSystem: 'FAT32',
  libraries: ['deviceLibrary', 'oneLibrary'],
  trackCount: 200,
  playlistCount: 12,
  maxPlaylistSize: 100,
  maxFolderDepth: 3
}
const drive = (id: string, info: Partial<DriveFacts>, firmware = '') =>
  checkDrive(player(id), { ...normal, ...info }, firmware, 'zh')
const track = (id: string, facts: AudioFacts, slots: number[] = [], fw = '') =>
  checkTrack(player(id), facts, slots, fw, 'en')

describe('standalone USB model profiles', () => {
  it('accepts omitted firmware and documented revision notation, not ambiguous decimals', () => {
    for (const value of ['', '1.10', 'v3.30', '1.30.1']) expect(validFirmware(value)).toBe(true)
    for (const value of ['1.1', '3', '3.30.1.2', '1.1.0', 'beta'])
      expect(validFirmware(value)).toBe(false)
  })
  it('has unique stable model IDs, verified links, and supports ordinary stereo audio', () => {
    expect(new Set(devices.map((d) => d.id)).size).toBe(devices.length)
    expect(devices.length).toBeGreaterThanOrEqual(24)
    for (const d of devices) {
      expect(new URL(d.source).protocol).toBe('https:')
      expect(new URL(d.manual).protocol).toBe('https:')
      for (const audio of [mp3, wav, aac]) expect(track(d.id, audio), d.id).toEqual([])
    }
  })
  it('keeps the OneLibrary list separate from exFAT support and the legacy CDJ-3000', () => {
    expect(
      devices
        .filter((d) => d.library === 'oneLibrary')
        .map((d) => d.id)
        .sort()
    ).toEqual(['CDJ-1500X', 'CDJ-3000X', 'OMNIS-DUO', 'OPUS-QUAD', 'XDJ-AN', 'XDJ-AZ'])
    expect(devices.filter((d) => d.exFat)).toHaveLength(9)
    expect(drive('CDJ-3000', { libraries: ['deviceLibrary'], fileSystem: 'exFAT' })).toEqual([])
    expect(drive('CDJ-3000X', { libraries: ['deviceLibrary'] })).toMatchObject([
      { category: 'library', severity: 'blocked' }
    ])
    expect(drive('CDJ-3000', { libraries: ['oneLibrary'] }, '3.30')).toMatchObject([
      { category: 'firmware', severity: 'unknown' }
    ])
    expect(drive('CDJ-3000', { libraries: ['oneLibrary'] }, '3.64')).toMatchObject([
      { category: 'library', severity: 'blocked' }
    ])
    expect(drive('XDJ-R1', {})).toMatchObject([{ category: 'library', severity: 'unknown' }])
  })
  it('reports file system restrictions globally and does not reject unrecognized names as incompatible', () => {
    expect(drive('CDJ-2000NXS2', { fileSystem: 'exFAT' })).toMatchObject([
      { category: 'filesystem', severity: 'blocked' }
    ])
    expect(drive('CDJ-3000X', { fileSystem: 'ntfs' })).toMatchObject([
      { category: 'filesystem', severity: 'blocked' }
    ])
    expect(drive('OPUS-QUAD', { fileSystem: '' })).toMatchObject([
      { category: 'filesystem', severity: 'unknown' }
    ])
    expect(drive('XDJ-AZ', { fileSystem: 'Mac OS Extended (Journaled)' })).toEqual([])
  })
  it('gates XDJ-RX support on the actual firmware feature, not on firmware presence', () => {
    expect(drive('XDJ-RX', {})).toEqual([])
    expect(drive('XDJ-RX', { fileSystem: 'HFS+' })).toMatchObject([
      { category: 'firmware', severity: 'unknown' }
    ])
    expect(drive('XDJ-RX', { fileSystem: 'HFS+' }, '1.29')).toMatchObject([
      { category: 'firmware', severity: 'blocked' }
    ])
    expect(drive('XDJ-RX', { fileSystem: 'HFS+' }, '1.30')).toEqual([])
    expect(drive('XDJ-RX', { maxPlaylistSize: 1001 }, '1.69')).toMatchObject([
      { category: 'firmware', severity: 'limited' }
    ])
    expect(drive('XDJ-RX', { maxPlaylistSize: 10000 }, '1.70')).toEqual([])
    expect(drive('XDJ-RX', { maxPlaylistSize: 10001 }, '1.70')).toMatchObject([
      { category: 'limits', severity: 'limited' }
    ])
  })
  it('distinguishes per-folder, per-volume and unconfirmed playlist limits', () => {
    expect(
      drive('CDJ-2000NXS', { trackCount: 30000, maxFilesInFolder: 10000, maxFolderDepth: 8 })
    ).toEqual([])
    expect(drive('CDJ-850', { trackCount: 10001 })).toMatchObject([
      { category: 'limits', severity: 'limited' }
    ])
    expect(drive('CDJ-3000X', { maxFilesInFolder: 10001, maxFolderDepth: 9 })).toHaveLength(2)
    expect(drive('XDJ-AZ', { playlistCount: 1001 })).toMatchObject([
      { category: 'limits', severity: 'unknown' }
    ])
  })
})

describe('actual audio parameters and cue slots', () => {
  it('uses actual Ogg signatures even when a file has a misleading WAV suffix', () => {
    expect(track('XDJ-AZ', { ...wav, codec: 'unknown', container: 'ogg' })).toMatchObject([
      { severity: 'blocked', category: 'audio' }
    ])
  })
  it('distinguishes supported sample rates between player generations', () => {
    const low = { ...mp3, sampleRate: 32000 }
    expect(track('CDJ-1500X', low)).toMatchObject([{ severity: 'blocked' }])
    expect(track('XDJ-RX3', low)).toEqual([])
    expect(track('XDJ-700', { ...low, bitrate: 160, sampleRate: 16000 })).toEqual([])
  })
  it('uses different tiers for NXS and NXS2 and for lossless codecs in M4A', () => {
    expect(track('CDJ-2000NXS', flac)).toMatchObject([{ severity: 'blocked', category: 'audio' }])
    expect(track('CDJ-2000NXS2', { ...flac, sampleRate: 96000 })).toEqual([])
    expect(track('XDJ-1000MK2', { ...wav, sampleRate: 96000 })).toMatchObject([
      { severity: 'blocked' }
    ])
    expect(track('XDJ-1000MK2', alac)).toEqual([])
    expect(track('XDJ-RX3', alac)).toMatchObject([{ severity: 'blocked' }])
    expect(track('XDJ-RX3', flac)).toEqual([])
    expect(track('OMNIS-DUO', alac)).toEqual([])
    expect(track('OMNIS-DUO', { ...alac, sampleRate: 88200 })).toMatchObject([
      { severity: 'blocked' }
    ])
  })
  it('checks firmware only on FLAC for the XDJ-XZ', () => {
    expect(track('XDJ-XZ', mp3)).toEqual([])
    expect(track('XDJ-XZ', flac)).toMatchObject([
      { category: 'firmware', severity: 'unknown', message: expect.stringContaining('1.10') }
    ])
    expect(track('XDJ-XZ', flac, [], 'v1.09')).toMatchObject([
      { category: 'firmware', severity: 'blocked' }
    ])
    expect(track('XDJ-XZ', flac, [], '1.10')).toEqual([])
    expect(track('XDJ-XZ', flac, [], 'invalid')).toMatchObject([{ severity: 'unknown' }])
  })
  it('checks the highest occupied slot rather than total count or pad count', () => {
    expect(track('CDJ-2000NXS', mp3, [2])).toEqual([])
    expect(track('CDJ-2000NXS', mp3, [3])).toMatchObject([{ category: 'cue', severity: 'limited' }])
    expect(track('XDJ-RR', mp3, [7])).toEqual([])
    expect(track('CDJ-900NXS', mp3, [0])).toMatchObject([{ category: 'cue', severity: 'limited' }])
    expect(checkTrack(player('XDJ-RR'), mp3, undefined, '', 'zh')).toMatchObject([
      { category: 'cue', severity: 'unknown' }
    ])
  })
  it('checks actual bit depth, encoding, containers and file extensions', () => {
    for (const facts of [
      { ...wav, extension: 'mp3' },
      { ...wav, bitDepth: 32 },
      { ...wav, codec: 'float' },
      { ...aac, aacProfile: 'HE-AAC' },
      { ...mp3, bitrate: 360 },
      { ...mp3, sampleRate: 32000 }
    ]) {
      expect(track('CDJ-3000', facts)).toMatchObject([
        { category: 'audio', severity: 'blocked', source: expect.stringContaining('https://') }
      ])
    }
    expect(track('CDJ-2000NXS', { ...mp3, sampleRate: 22050, bitrate: 8 })).toEqual([])
    expect(track('CDJ-2000NXS', { ...mp3, sampleRate: 22050, bitrate: 192 })).toMatchObject([
      { severity: 'blocked' }
    ])
  })
  it('does not treat partial facts or unverified channels as confirmed compatibility', () => {
    for (const facts of [
      { ...wav, bitDepth: undefined },
      { ...wav, codec: 'unknown' },
      { ...wav, channels: 6 },
      { ...mp3, bitrate: undefined },
      { ...mp3, channels: undefined },
      { ...aac, aacProfile: undefined },
      { ...mp3, sampleRate: undefined }
    ]) {
      expect(track('CDJ-3000X', facts)).toMatchObject([{ category: 'audio', severity: 'unknown' }])
    }
  })
})
