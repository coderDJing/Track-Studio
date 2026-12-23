import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { probeExternalLibraries } from './detect'
import * as engineDatabase from '../engineDj/database'
import { readTraktorConfiguredRoots } from './traktorConfig'
import { isSeratoV4Library } from './seratoV4'

vi.mock('electron', () => ({
  app: { getPath: (name: string) => path.resolve('test-source-probe', name) }
}))
vi.mock('node:fs/promises', () => ({
  default: { access: vi.fn(), readdir: vi.fn().mockRejectedValue(new Error('absent')) }
}))
vi.mock('./traktorConfig', () => ({ readTraktorConfiguredRoots: vi.fn().mockResolvedValue([]) }))
vi.mock('./seratoV4', () => ({
  getSeratoV4LibraryDir: () => path.resolve('test-source-probe/serato-v4/Library'),
  isSeratoV4Library: vi.fn().mockResolvedValue(false)
}))
afterEach(() => vi.clearAllMocks())

describe('external library source probe', () => {
  it('shares concurrent probes and refreshes after completion', async () => {
    const musicRoot = path.resolve('test-source-probe/music/_Serato_')
    vi.mocked(fs.access).mockImplementation(async (target) => {
      if (String(target) !== path.join(musicRoot, 'database V2')) throw new Error('absent')
    })
    const first = probeExternalLibraries()
    const second = probeExternalLibraries()
    expect(first).toBe(second)
    expect((await first)[0].sourcePath).toBe(musicRoot)
    expect(
      vi.mocked(fs.access).mock.calls.some(([target]) => /^[A-Z]:\\_Serato_/i.test(String(target)))
    ).toBe(process.platform === 'win32')
    vi.mocked(fs.access).mockRejectedValue(new Error('removed'))
    expect((await probeExternalLibraries())[0].available).toBe(false)
  })

  it.skipIf(process.platform !== 'win32')(
    'finds a drive-root Serato library without launching a shell',
    async () => {
      vi.mocked(fs.access).mockImplementation(async (target) => {
        if (String(target) !== 'G:\\_Serato_\\Subcrates') throw new Error('absent')
      })
      expect((await probeExternalLibraries())[0].sourcePath).toBe('G:\\_Serato_')
    }
  )

  it('detects Engine DJ from the desktop music folder', async () => {
    const file = path.resolve('test-source-probe/music/Engine Library/Database2/m.db')
    vi.mocked(fs.access).mockImplementation(async (target) => {
      if (String(target) !== file) throw new Error('absent')
    })
    expect((await probeExternalLibraries()).find((p) => p.kind === 'engineDj')).toMatchObject({
      available: true,
      sourcePath: file
    })
  })

  it('does not advertise an old desktop library as a write destination', async () => {
    const music = path.resolve('test-source-probe/music')
    vi.mocked(fs.access).mockImplementation(async (target) => {
      if (target !== engineDatabase.legacyEngineDatabasePath(music))
        throw Object.assign(new Error('absent'), { code: 'ENOENT' })
    })
    const read = vi.spyOn(engineDatabase, 'readLegacyEngineVersion').mockReturnValue('1.18.0')
    try {
      expect((await probeExternalLibraries()).find((p) => p.kind === 'engineDj')).toMatchObject({
        available: false,
        legacyEngineVersion: '1.18.0',
        sourcePath: ''
      })
      expect(read).toHaveBeenCalledWith(music)
    } finally {
      read.mockRestore()
    }
  })

  it('uses Traktor RootDirectory from the app configuration', async () => {
    const root = path.resolve('test-source-probe/custom-traktor')
    vi.mocked(readTraktorConfiguredRoots).mockResolvedValue([root])
    vi.mocked(fs.access).mockImplementation(async (target) => {
      if (String(target) !== path.join(root, 'collection.nml')) throw new Error('absent')
    })
    const traktor = (await probeExternalLibraries()).find((probe) => probe.kind === 'traktor')
    expect(traktor?.sourcePath).toBe(path.join(root, 'collection.nml'))
  })

  it('shows one desktop source when the current and local legacy libraries coexist', async () => {
    vi.mocked(isSeratoV4Library).mockResolvedValueOnce(true)
    const legacy = path.resolve('test-source-probe/music/_Serato_/Subcrates')
    vi.mocked(fs.access).mockImplementation(async (target) => {
      if (target !== legacy) throw new Error('absent')
    })
    const serato = (await probeExternalLibraries()).filter((probe) => probe.kind === 'serato')
    expect(serato.map((probe) => probe.sourcePath)).toEqual([
      path.resolve('test-source-probe/serato-v4/Library')
    ])
  })

  it.skipIf(process.platform !== 'darwin' && process.platform !== 'win32')(
    'retains a drive-root crate library alongside the current desktop library',
    async () => {
      const volume = process.platform === 'darwin' ? '/Volumes/DJ USB' : 'G:/'
      if (process.platform === 'darwin') {
        const entry = Object.assign(new Dirent(), { name: 'DJ USB', isDirectory: () => true })
        const readVolumes: (path: string, options: { withFileTypes: true }) => Promise<Dirent[]> =
          fs.readdir
        vi.mocked(readVolumes).mockResolvedValueOnce([entry])
      }
      const root = path.join(volume, '_Serato_')
      vi.mocked(isSeratoV4Library).mockResolvedValueOnce(true)
      vi.mocked(fs.access).mockImplementation(async (target) => {
        if (target !== path.join(root, 'database V2')) throw new Error('absent')
      })
      const serato = (await probeExternalLibraries()).filter((probe) => probe.kind === 'serato')
      expect(serato.map((probe) => probe.sourcePath)).toEqual([
        path.resolve('test-source-probe/serato-v4/Library'),
        root
      ])
    }
  )

  it('finds the Serato 4 database with no legacy source', async () => {
    vi.mocked(fs.access).mockRejectedValue(new Error('absent'))
    vi.mocked(isSeratoV4Library).mockResolvedValue(true)
    const serato = (await probeExternalLibraries()).find((probe) => probe.kind === 'serato')
    expect(serato?.sourcePath).toBe(path.resolve('test-source-probe/serato-v4/Library'))
  })
})
