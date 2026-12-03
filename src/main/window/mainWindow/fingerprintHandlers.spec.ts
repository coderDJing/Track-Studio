// Run: pnpm exec vitest run src/main/window/mainWindow/fingerprintHandlers.spec.ts
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { registerFingerprintHandlers } from './fingerprintHandlers'

const { on, collect, analyze, save, checkMerge } = vi.hoisted(() => ({
  on: vi.fn(),
  collect: vi.fn(),
  analyze: vi.fn(),
  save: vi.fn(),
  checkMerge: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { on, handle: vi.fn() } }))
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../../utils', () => ({
  collectFilesWithExtensions: collect,
  getSongsAnalyseResult: analyze
}))
vi.mock('../../store', () => ({
  default: { settingConfig: { audioExt: ['.mp3'] }, songFingerprintList: [] }
}))
vi.mock('../../fingerprintStore', () => ({ default: { unionFingerprintListWithStats: save } }))
vi.mock('../../services/libraryMerge/runtime', () => ({
  assertLibraryMergeMutationAllowed: checkMerge
}))

beforeEach(() => vi.resetAllMocks())

it.each(['merge', 'scan', 'database'])(
  'clears progress and reports %s errors on the manual scan channel',
  async (step) => {
    const send = vi.fn()
    const sendProgress = vi.fn()
    registerFingerprintHandlers({
      sendProgress,
      getWindow: () => ({ webContents: { send } }) as unknown as BrowserWindow
    })
    collect.mockResolvedValue(['song.mp3'])
    analyze.mockResolvedValue({
      songsAnalyseResult: [{ sha256_Hash: 'hash' }],
      errorSongsAnalyseResult: []
    })
    const error = new Error(step)
    if (step === 'merge')
      checkMerge.mockImplementation(() => {
        throw error
      })
    if (step === 'scan') collect.mockRejectedValue(error)
    if (step === 'database') save.mockRejectedValue(error)
    const [, run] = on.mock.calls.find(([channel]) => channel === 'addSongFingerprint')!
    await run({}, ['Folder'])
    const id = sendProgress.mock.lastCall?.[0].id
    expect(id).toMatch(/^fingerprints_/)
    expect(sendProgress).toHaveBeenLastCalledWith({ id, dismiss: true })
    expect(send.mock.calls).toEqual([['addSongFingerprintFinished', { error: step }, id]])
    if (step !== 'merge')
      expect(collect).toHaveBeenCalledWith('Folder', ['.mp3'], { throwOnError: true })
  }
)

it('analyzes overlapping folder results once per file while retaining separate copies', async () => {
  const send = vi.fn()
  const sendProgress = vi.fn()
  registerFingerprintHandlers({
    sendProgress,
    getWindow: () => ({ webContents: { send } }) as unknown as BrowserWindow
  })
  const track = 'Music/Set/live.mp3'
  const copy = 'Music/Set/live-copy.mp3'
  collect.mockResolvedValueOnce([track, copy]).mockResolvedValueOnce([track, copy])
  analyze.mockImplementation(async (paths: string[]) => ({
    songsAnalyseResult: paths.map(() => ({ sha256_Hash: 'same' })),
    errorSongsAnalyseResult: []
  }))
  save.mockResolvedValue({ totalBefore: 3, totalAfter: 4, addedCount: 1, alreadyExistingCount: 0 })
  const [, run] = on.mock.calls.find(([channel]) => channel === 'addSongFingerprint')!
  await run({}, ['Music', 'Music/Set', 'Music'])
  expect(collect).toHaveBeenCalledTimes(2)
  expect(analyze).toHaveBeenCalledWith(
    [path.normalize(track), path.normalize(copy)],
    expect.any(Function)
  )
  expect(sendProgress).toHaveBeenCalledWith(
    expect.objectContaining({ titleKey: 'fingerprints.analyzeInit', total: 2 })
  )
  expect(send).toHaveBeenCalledWith(
    'addSongFingerprintFinished',
    expect.objectContaining({
      scannedCount: 2,
      duplicatesRemovedCount: 1,
      fingerprintAddedCount: 1
    }),
    expect.any(String)
  )
})
