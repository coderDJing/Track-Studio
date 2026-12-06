// Run: pnpm exec vitest run src/main/window/mainWindow/importHandlers.spec.ts
import type { BrowserWindow } from 'electron'
import path from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { registerImportHandlers } from './importHandlers'
import { isImportSongsBusy } from '../../services/libraryMerge/operationActivity'

const { on, handle, scan, analyze, checkLock } = vi.hoisted(() => ({
  on: vi.fn(),
  handle: vi.fn(),
  scan: vi.fn(),
  analyze: vi.fn(),
  checkLock: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { on, handle } }))
vi.mock('../../services/mixtapeStudioExports', () => ({}))
vi.mock('../../services/importStudioExport', () => ({}))
vi.mock('../../utils', () => ({ collectFilesWithExtensions: scan, getSongsAnalyseResult: analyze }))
vi.mock('../../services/libraryMerge/runtime', () => ({
  assertLibraryMergeMutationAllowed: checkLock
}))
vi.mock('../../store', () => ({
  default: { settingConfig: { audioExt: ['.mp3'] }, songFingerprintList: [] }
}))
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../../fingerprintStore', () => ({ default: {} }))
vi.mock('../../recycleBinService', () => ({}))
vi.mock('../../ipc/setListHandlers', () => ({}))
vi.mock('../../curatedArtistLibrary', () => ({}))
vi.mock('../../services/globalSongSearch', () => ({}))
vi.mock('../../services/playlistTrackNumbers', () => ({}))
vi.mock('../../services/playlistAddedAt', () => ({}))
vi.mock('../../setListDb', () => ({}))
vi.mock('../../services/trackVersions', () => ({}))
vi.mock('../../cloudSyncScheduler', () => ({}))

beforeEach(() => vi.resetAllMocks())

it.each(['empty', 'unreadable', 'locked', 'overlap'])(
  'finishes a %s scan and releases the import',
  async (scenario) => {
    const send = vi.fn()
    const progress = vi.fn()
    registerImportHandlers(progress, () => ({ webContents: { send } }) as unknown as BrowserWindow)
    const [, run] = on.mock.calls[0]
    scan.mockResolvedValue([])
    if (scenario === 'unreadable') scan.mockRejectedValue(new Error('unreadable'))
    if (scenario === 'locked')
      checkLock.mockImplementation(() => {
        throw new Error('locked')
      })
    if (scenario === 'overlap') {
      scan
        .mockResolvedValueOnce(['Music/Set/song.mp3'])
        .mockResolvedValueOnce(['Music/Set/./song.mp3'])
      analyze.mockRejectedValue(new Error('analysis failed'))
    }
    await run(
      {},
      {
        selectedPaths: ['Music', 'Music/.', 'Music/Set'],
        songListUUID: 'list',
        deduplicateMode: 'batch'
      }
    )
    expect(isImportSongsBusy()).toBe(false)
    const id = expect.stringMatching(/^import_/)
    if (scenario === 'empty') {
      expect(send.mock.calls).toEqual([['noAudioFileWasScanned', id]])
      expect(scan).toHaveBeenCalledTimes(2)
    } else {
      expect(send.mock.calls).toEqual([
        [
          'importFinished',
          'list',
          { error: scenario === 'overlap' ? 'analysis failed' : scenario },
          id
        ]
      ])
    }
    if (scenario === 'locked') expect(scan).not.toHaveBeenCalled()
    else expect(scan).toHaveBeenCalledWith('Music', ['.mp3'], { throwOnError: true })
    if (scenario === 'overlap')
      expect(analyze).toHaveBeenCalledWith(
        [path.normalize('Music/Set/song.mp3')],
        expect.any(Function),
        'pcm'
      )
  }
)
