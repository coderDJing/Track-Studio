// pnpm exec vitest run src/renderer/src/components/libraryItem
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleUsbPlaylistExport } from './handleUsbPlaylistExport'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  confirm: vi.fn(),
  findPath: vi.fn(),
  busy: vi.fn()
}))

vi.mock('@renderer/utils/libraryUtils', () => ({ default: { findDirPathByUuid: mocks.findPath } }))
vi.mock('@renderer/utils/openUsbImport', () => ({ openUsbImport: mocks.open }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: mocks.confirm }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

const source = { uuid: 'local', name: 'Friday', type: 'songList' } as const
const set = { ...source, type: 'setList' } as const
const runtime = { isProgressing: false }
const scan = {
  songListUUID: 'local',
  scanData: [
    { filePath: 'C:\\Music\\01.mp3', playlistTrackNumber: 2 },
    { filePath: 'C:\\Music\\02.flac', playlistTrackNumber: 1 }
  ],
  perf: { skippedCount: 0, failedCount: 0 }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: mocks.invoke } } })
  mocks.findPath.mockReturnValue('CuratedLibrary/Friday')
  runtime.isProgressing = false
})

afterEach(() => vi.unstubAllGlobals())

describe('USB whole playlist export', () => {
  it('requests a full scan and passes the persisted order and source name', async () => {
    mocks.invoke.mockResolvedValue(scan)
    mocks.open.mockImplementation(() => expect(runtime.isProgressing).toBe(true))
    await handleUsbPlaylistExport(source, runtime, mocks.busy)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).toHaveBeenCalledWith('scanSongList', 'CuratedLibrary/Friday', 'local')
    expect(mocks.open).toHaveBeenCalledWith({
      sourcePlaylistName: 'Friday',
      verifySource: expect.any(Function),
      filePaths: ['C:\\Music\\02.flac', 'C:\\Music\\01.mp3']
    })
    expect(runtime.isProgressing).toBe(false)
  })

  it('keeps SET positions including multiple uses of the same file', async () => {
    const filePaths = ['/Volumes/Music/B.wav', '/Volumes/Music/A.mp3', '/Volumes/Music/B.wav']
    mocks.invoke.mockResolvedValue({
      songListUUID: 'local',
      scanData: filePaths.map((filePath, index) => ({ filePath, setItemId: String(index) }))
    })
    await handleUsbPlaylistExport(set, runtime, mocks.busy)
    expect(mocks.findPath).not.toHaveBeenCalled()
    expect(mocks.invoke).toHaveBeenCalledWith('setList:load-items', 'local', {
      requireComplete: true
    })
    expect(mocks.open).toHaveBeenCalledWith({
      sourcePlaylistName: 'Friday',
      verifySource: expect.any(Function),
      filePaths
    })
    expect(runtime.isProgressing).toBe(false)
  })

  it('rechecks membership and exact order independently of the audio hashes', async () => {
    const rows = (files: string[]) => ({
      songListUUID: 'local',
      scanData: files.map((name) => ({ filePath: '/Volumes/Music/' + name + '.wav' }))
    })
    mocks.invoke.mockResolvedValue(rows(['A', 'B', 'A']))
    mocks.open.mockImplementation(
      async ({ verifySource }: { verifySource: () => Promise<boolean> }) => {
        expect(await verifySource()).toBe(true)
        for (const files of [
          ['A', 'A', 'B'],
          ['A', 'B'],
          ['A', 'B', 'A', 'C']
        ]) {
          mocks.invoke.mockResolvedValueOnce(rows(files))
          expect(await verifySource()).toBe(false)
        }
        mocks.invoke.mockRejectedValueOnce(new Error('offline'))
        expect(await verifySource()).toBe(false)
      }
    )
    await handleUsbPlaylistExport(set, runtime, mocks.busy)
    expect(mocks.open).toHaveBeenCalledOnce()
  })

  it('refuses partial or mismatched scans and missing scan status', async () => {
    for (const result of [
      null,
      { ...scan, songListUUID: 'another' },
      { ...scan, scanData: undefined },
      { ...scan, perf: undefined },
      { ...scan, perf: { skippedCount: 1, failedCount: 0 } },
      { ...scan, perf: { skippedCount: 0, failedCount: 1 } }
    ]) {
      mocks.invoke.mockResolvedValueOnce(result)
      await handleUsbPlaylistExport(source, runtime, mocks.busy)
      expect(runtime.isProgressing).toBe(false)
    }
    expect(mocks.open).not.toHaveBeenCalled()
    expect(mocks.confirm).toHaveBeenCalledTimes(6)
  })

  it('refuses incomplete SETs and handles scan errors without dropping tracks', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('read failed'))
    await handleUsbPlaylistExport(set, runtime, mocks.busy)
    mocks.invoke.mockResolvedValueOnce({ ...scan, songListUUID: 'another' })
    await handleUsbPlaylistExport(set, runtime, mocks.busy)
    for (const item of [
      { filePath: '' },
      { filePath: '/Music/A.mp3', fileMissing: true },
      { filePath: '/Music/B.wav', neteasePendingDownload: true },
      { filePath: 'frkb-preview://qqmusic/test.mp3' },
      { filePath: 'netease-pending:pending' },
      { filePath: 'https://test.invalid/test.mp3' }
    ]) {
      mocks.invoke.mockResolvedValueOnce({ ...scan, scanData: [scan.scanData[0], item] })
      await handleUsbPlaylistExport(set, runtime, mocks.busy)
      expect(runtime.isProgressing).toBe(false)
    }
    expect(mocks.open).not.toHaveBeenCalled()
    expect(mocks.confirm).toHaveBeenCalledTimes(8)
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: ['usbImport.incompleteSource'] })
    )
  })

  it('distinguishes empty playlists from failures and preserves an existing busy task', async () => {
    runtime.isProgressing = true
    await handleUsbPlaylistExport(source, runtime, mocks.busy)
    expect(mocks.busy).toHaveBeenCalledOnce()
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(runtime.isProgressing).toBe(true)
    runtime.isProgressing = false
    mocks.invoke.mockResolvedValueOnce({ ...scan, scanData: [] })
    await handleUsbPlaylistExport(source, runtime, mocks.busy)
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ content: ['usbImport.emptySource'] })
    )
    expect(mocks.open).not.toHaveBeenCalled()
    expect(runtime.isProgressing).toBe(false)
  })
})
