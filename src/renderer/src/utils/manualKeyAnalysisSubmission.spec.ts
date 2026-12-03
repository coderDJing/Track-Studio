import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  promptAndQueueManualKeyAnalysisBatch,
  scanSongListsForMissingAnalysisFiles
} from './manualKeyAnalysis'

const mocks = vi.hoisted(() => ({
  findPath: vi.fn(),
  select: vi.fn(),
  confirm: vi.fn(),
  resolveLocalFiles: vi.fn(async (paths: string[]) => paths),
  invoke: vi.fn()
}))

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: { findDirPathByUuid: mocks.findPath }
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: mocks.confirm }))
vi.mock('@renderer/components/analysisBpmRangeDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => ({ setting: {} }) }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/neteaseLocalFiles', () => ({
  ensureNeteaseLocalFilePaths: mocks.resolveLocalFiles
}))
vi.mock('@renderer/components/trackReanalysisDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/trackReanalysisRuntimeGate', () => ({
  showTrackReanalysisRuntimeBlockedHint: vi.fn()
}))
vi.mock('@renderer/utils/trackReanalysis', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./trackReanalysis')>()),
  promptTrackAnalysisSelection: mocks.select
}))

const selection = { key: true, beatGrid: false, waveform: false, structure: false, energy: false }
const filePath = '/music/first.wav'
const otherFilePath = '/music/second.wav'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.invoke.mockReset()
  mocks.findPath.mockReturnValue('library/CuratedLibrary/song-list')
  mocks.select.mockResolvedValue({ files: [filePath, otherFilePath], selection })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: mocks.invoke } } })
})

afterEach(() => vi.unstubAllGlobals())

describe('analysis submission', () => {
  it('refuses to scan an empty path from a playlist that was just removed', async () => {
    const onPlaylistScanned = vi.fn()
    mocks.findPath.mockReturnValue('')
    await expect(
      scanSongListsForMissingAnalysisFiles(['removed-playlist'], true, { onPlaylistScanned })
    ).rejects.toThrow('tracks.analysisSourceUnavailable')
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(onPlaylistScanned).toHaveBeenCalledTimes(1)
  })

  it('accepts a successful empty scan and rejects a mismatched playlist response', async () => {
    mocks.invoke.mockResolvedValueOnce({ scanData: [], songListUUID: 'playlist' })
    await expect(scanSongListsForMissingAnalysisFiles(['playlist'], true)).resolves.toEqual([])
    mocks.invoke.mockResolvedValueOnce({ scanData: [], songListUUID: 'other-playlist' })
    await expect(scanSongListsForMissingAnalysisFiles(['playlist'], true)).rejects.toThrow(
      'tracks.analysisSourceUnavailable'
    )
  })

  it('drops a track completed while waiting for the pending-file check', async () => {
    const rows = {
      songInfoArr: [{ filePath }, { filePath: otherFilePath }] as {
        filePath: string
        key?: string
      }[],
      missingWaveformFilePaths: []
    }
    mocks.invoke.mockResolvedValueOnce({ batchId: 'one-track', queued: 1 })
    const result = await promptAndQueueManualKeyAnalysisBatch(
      [filePath, otherFilePath],
      'tracks.analyzingPlaylist',
      {
        getCurrentRows: () => rows,
        filterQueueFiles: async (files) => {
          rows.songInfoArr = [{ filePath, key: '4A' }, { filePath: otherFilePath }]
          return files
        }
      }
    )
    expect(mocks.invoke).toHaveBeenCalledWith(
      'key-analysis:queue-manual-batch',
      expect.objectContaining({ filePaths: [otherFilePath] })
    )
    expect(result.batchId).toBe('one-track')
  })

  it('leaves the stale playlist before resolving local files for the queue', async () => {
    let current = true
    await expect(
      promptAndQueueManualKeyAnalysisBatch([filePath, otherFilePath], 'tracks.analyzingPlaylist', {
        shouldContinue: () => current,
        filterQueueFiles: async (files) => {
          current = false
          return files
        }
      })
    ).resolves.toMatchObject({ aborted: true })
    expect(mocks.resolveLocalFiles).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('shows an explanation when the main process rejects a manual batch', async () => {
    mocks.invoke.mockResolvedValueOnce({ batchId: '', queued: 0, blocked: true })
    await expect(
      promptAndQueueManualKeyAnalysisBatch([filePath, otherFilePath], 'tracks.analyzingPlaylist')
    ).resolves.toMatchObject({ blocked: true })
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ content: ['tracks.analysisQueueFailed'], confirmShow: false })
    )
  })
})
